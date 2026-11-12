"""Bơm dữ liệu mock theo giờ vào trạm mô phỏng để XGBoost dự báo liên tục (quyết định 13/11/2026, chỉ dùng ở dev).

    python -m scripts.mock_hourly_feed --station ST002 --csv ../ml/data/dataset.csv            # điền 120 giờ, dự báo
    python -m scripts.mock_hourly_feed --station ST002 --csv ../ml/data/dataset.csv --loop     # lặp mỗi giờ

- Giờ `h` (giờ Việt Nam) lấy số liệu của cùng ngày, cùng giờ ở năm gần nhất có trong CSV (vd 13/11/2026 14:00 ←
  13/11/2025 14:00): dữ liệu có chu kỳ ngày và mùa như thật, các giờ liền nhau nối tiếp nhau.
- Mỗi lượt điền đủ `--hours` giờ gần nhất tới giờ đã chốt mới nhất (chạy lại không đổi gì), rồi chạy dự báo ngay
  cho trạm (`trigger = manual`) để không phụ thuộc lịch dự báo đã chạy trước khi có dữ liệu.
- Chỉ ghi vào trạm `is_simulated` (trạm thật bị từ chối), trạm mang nhãn "Mô phỏng" trên web và trợ lý.
"""

import argparse
import asyncio
import logging
import sys
from datetime import datetime, timedelta
from pathlib import Path

from app.core import settings_store, timeutil
from app.core.db import get_engine, run_in_transaction
from app.modules.devices import service as devices
from app.modules.forecast import service as forecast
from app.modules.hourly import service as hourly
from app.modules.hourly.service import ImportedHour, import_hours
from app.modules.mlruntime.registry import registry
from scripts.import_hourly_csv import CsvImportError, read_hours

log = logging.getLogger("mock_feed")
HOUR = timedelta(hours=1)
LOOP_DELAY_S = 90  # chờ thêm sau mốc chốt giờ để chắc giờ mới đã đóng


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Bơm dữ liệu mock theo giờ vào trạm mô phỏng và chạy dự báo")
    p.add_argument("--station", required=True, help="mã trạm mô phỏng, vd ST002")
    p.add_argument("--csv", type=Path, required=True, help="CSV dạng dataset.csv")
    p.add_argument("--hours", type=int, default=120, help="số giờ gần nhất luôn có dữ liệu (≥ 73 để dự báo)")
    p.add_argument("--loop", action="store_true", help="lặp mỗi giờ (service dev mock-feed)")
    p.add_argument("--no-forecast", action="store_true", help="chỉ nạp dữ liệu, không chạy dự báo")
    return p.parse_args(argv)


class SeasonalSource:
    """Tra số liệu cho một giờ bất kỳ từ CSV theo cùng ngày-giờ ở năm gần nhất có dữ liệu."""

    def __init__(self, rows: list[ImportedHour]):
        self._by_local = {timeutil.to_local(r.hour_end).replace(tzinfo=None): r for r in rows}
        self._years = sorted({t.year for t in self._by_local}, reverse=True)

    def for_hour(self, hour_end: datetime) -> ImportedHour | None:
        """Số liệu cho nhãn giờ `hour_end` (UTC); không năm nào có ngày-giờ đó (vd 29/02) thì None (để trống)."""
        local = timeutil.to_local(hour_end).replace(tzinfo=None)
        for year in self._years:
            if year > local.year:
                continue
            try:
                row = self._by_local.get(local.replace(year=year))
            except ValueError:  # 29/02 ở năm không nhuận
                continue
            if row is not None:
                return ImportedHour(hour_end=hour_end, aqi=row.aqi, pm25=row.pm25, pm10=row.pm10,
                                    temperature=row.temperature, humidity=row.humidity)  # fmt: skip
        return None


def wanted_hours(source: SeasonalSource, latest: datetime, count: int) -> list[ImportedHour]:
    """`count` giờ gần nhất tới `latest` (UTC, đã chốt), cũ → mới, bỏ giờ không có dữ liệu nguồn."""
    hours = (latest - HOUR * i for i in range(count - 1, -1, -1))
    return [h for h in (source.for_hour(t) for t in hours) if h is not None]


async def feed_once(code: str, source: SeasonalSource, count: int, run_forecast: bool, now: datetime) -> str:
    """Một lượt: điền các giờ còn thiếu tới giờ đã chốt mới nhất, rồi dự báo cho giờ đó. Trả dòng tóm tắt."""
    latest = await hourly.latest_closable_hour(now)
    hours = wanted_hours(source, latest, count)

    async def work(session):
        node = next((n for n in await devices.list_nodes(session) if n.station_code == code.upper()), None)
        if node is None:
            raise CsvImportError(f"Không có trạm {code}")
        try:
            return node, await import_hours(session, node, hours, now)
        except ValueError as exc:
            raise CsvImportError(str(exc)) from None

    node, stats = await run_in_transaction(work)
    line = (f"{node.station_code}: thêm {stats['inserted']}, cập nhật {stats['updated']}, "
            f"không đổi {stats['unchanged']} giờ, tới {timeutil.to_local(latest):%Y-%m-%d %H:%M}")  # fmt: skip
    if run_forecast:
        if registry.current() is None:
            await registry.rescan()
        status = await forecast.run_node(node.id, latest, now, trigger="manual") if registry.current() else "no_model"
        line += f"; dự báo: {status}"
    return line


async def seconds_until_next(now: datetime) -> float:
    """Số giây tới khi giờ kế tiếp được chốt (giờ đã chốt mới nhất + 1 giờ + hour_close_grace_s) và thêm 90 giây."""
    latest = await hourly.latest_closable_hour(now)
    grace = timedelta(seconds=await settings_store.get("hour_close_grace_s"))
    return max(60.0, (latest + HOUR + grace - now).total_seconds() + LOOP_DELAY_S)


async def _main(argv: list[str] | None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    args = parse_args(argv)
    try:
        source = SeasonalSource(read_hours(args.csv))
        while True:
            try:
                log.info(await feed_once(args.station, source, args.hours, not args.no_forecast, timeutil.now()))
            except CsvImportError:
                raise
            except Exception:  # noqa: BLE001 — chế độ lặp: DB/model lỗi tạm thời thì thử lại lượt sau
                if not args.loop:
                    raise
                log.exception("Lượt bơm mock lỗi, thử lại lượt sau")
            if not args.loop:
                return 0
            await asyncio.sleep(await seconds_until_next(timeutil.now()))
    except CsvImportError as exc:
        print(f"Lỗi: {exc}", file=sys.stderr)
        return 1
    finally:
        await get_engine().dispose()


if __name__ == "__main__":
    sys.exit(asyncio.run(_main(None)))
