"""API Admin dữ liệu `/api/v1/admin/data/*` (backend_design 11.8, A7). Admin và operator (xuất CSV là việc
vận hành, P7).

- `completeness`: ma trận node × giờ (số mẫu, số bị loại vì Gateway chưa duyệt/thời điểm không tin cậy, độ phủ).
- `export.csv`: xuất dạng stream (không nạp hết vào bộ nhớ). `resolution=hour` đúng schema `dataset.csv`
  (`time,AQI,pm10,pm2_5,Humidity,Temperature`, `time` là giờ Việt Nam không kèm múi giờ, như scripts.import_hourly_csv
  đọc vào); `raw` gồm mọi bản ghi kèm tên cờ chất lượng.
"""

import csv
import io
import math
from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse

from app.core import params, timeutil
from app.core.db import get_sessionmaker, run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.core.timeutil import floor_hour, to_local
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentActor, lang_of
from app.modules.devices import service as devices
from app.modules.hourly import service as hourly
from app.modules.telemetry import service as telemetry
from app.modules.telemetry.qc import flag_names

router = APIRouter(prefix="/admin/data", tags=["admin"])

From = Annotated[datetime | None, Query(alias="from")]
HOUR = timedelta(hours=1)
DEFAULT_RANGE = timedelta(days=7)
COMPLETENESS_MAX = timedelta(days=31)
EXPORT_MAX = {"raw": timedelta(days=31), "hour": timedelta(days=730)}
RAW_COLUMNS = ["measured_at", "received_at", "gateway_id", "pm25", "pm10", "co2", "tvoc", "temperature", "humidity",
               "battery_pct", "aqi_instant", "qc"]  # fmt: skip
HOUR_COLUMNS = ["time", "AQI", "pm10", "pm2_5", "Humidity", "Temperature"]  # đúng thứ tự cột của dataset.csv


@router.get("/completeness")
async def completeness(_: CurrentActor, request: Request, from_: From = None, to: datetime | None = None) -> dict:
    """Heatmap độ phủ (mặc định 7 ngày, tối đa 31): mỗi node một hàng, mỗi giờ một ô; giờ không có dữ liệu = null."""
    start, end = params.time_range(lang_of(request), from_, to, DEFAULT_RANGE, COMPLETENESS_MAX)
    start, end = floor_hour(start), floor_hour(end)
    hours = [start + HOUR * (i + 1) for i in range(int((end - start) / HOUR))]
    index = {h: i for i, h in enumerate(hours)}

    async def work(s):
        return await devices.list_nodes(s), await hourly.completeness(s, start, end)

    nodes, cells = await run_in_transaction(work)
    rows = {n.id: {"id": n.id, "station_code": n.station_code, "name": n.name, "status": n.status,
                   "is_simulated": n.is_simulated, "samples": [None] * len(hours), "excluded": [0] * len(hours),
                   "coverage": [None] * len(hours)} for n in nodes}  # fmt: skip
    for c in cells:
        row, i = rows.get(c.node_id), index.get(c.hour_end)
        if row is None or i is None:
            continue
        row["samples"][i], row["excluded"][i] = c.n_samples, c.n_excluded
        row["coverage"][i] = None if c.coverage is None else round(float(c.coverage), 3)
    return {"from": timeutil.iso_local(start), "to": timeutil.iso_local(end),
            "hours": [timeutil.iso_local(h) for h in hours], "nodes": list(rows.values())}  # fmt: skip


@router.get("/export.csv")
async def export_csv(
    actor: CurrentActor,
    request: Request,
    node_id: Annotated[int, Query(ge=1)],
    resolution: Literal["raw", "hour"] = "hour",
    from_: From = None,
    to: datetime | None = None,
) -> StreamingResponse:
    """Xuất CSV một node (mặc định 7 ngày; thô tối đa 31 ngày, theo giờ tối đa 2 năm). Có audit."""
    lang = lang_of(request)
    start, end = params.time_range(lang, from_, to, DEFAULT_RANGE, EXPORT_MAX[resolution])

    async def check(s):
        node = await devices.get_node(s, node_id)
        if node is None:
            raise AppError("NODE_NOT_FOUND", 404, t("errors.NODE_NOT_FOUND", lang))
        await audit.record(s, "data.export", user_id=actor.user.id, username=actor.user.username, entity_type="node",
                           entity_id=node.id, changes={"resolution": resolution, "from": start.isoformat(),
                                                       "to": end.isoformat()}, ip=actor.ip)  # fmt: skip
        return node.station_code

    code = await run_in_transaction(check)
    name = f"{code}_{resolution}_{to_local(start):%Y%m%d}-{to_local(end):%Y%m%d}.csv"
    rows = _raw_rows(node_id, start, end) if resolution == "raw" else _hour_rows(node_id, start, end)
    return StreamingResponse(
        _csv(RAW_COLUMNS if resolution == "raw" else HOUR_COLUMNS, rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )


async def _raw_rows(node_id: int, start: datetime, end: datetime):
    """Từng số đo thô (giờ Việt Nam, kèm tên cờ chất lượng nối bằng `|`)."""
    async with get_sessionmaker()() as session:
        async for m in telemetry.stream_readings(session, node_id, start, end):
            yield [timeutil.iso_local(m.measured_at), timeutil.iso_local(m.received_at), m.gateway_id, m.pm25, m.pm10,
                   m.co2, m.tvoc, m.temperature, m.humidity, m.battery_pct, m.aqi_instant,
                   "|".join(flag_names(m.qc_flags))]  # fmt: skip


async def _hour_rows(node_id: int, start: datetime, end: datetime):
    """Từng giờ theo schema dataset.csv: `time` = nhãn giờ (hour_end) theo giờ Việt Nam, không kèm múi giờ."""
    async with get_sessionmaker()() as session:
        async for h in hourly.stream_hours(session, node_id, start, end):
            yield [to_local(h.hour_end).strftime("%Y-%m-%dT%H:%M:%S"), h.aqi, _cut(h.pm10_avg, 1),
                   _cut(h.pm25_avg, 2), _r(h.humidity_avg, 0), _r(h.temperature_avg, 1)]  # fmt: skip


async def _csv(header: list[str], rows):
    """Ghi CSV theo từng khối ~200 dòng; ô trống cho giá trị thiếu."""
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(header)
    n = 0
    async for row in rows:
        writer.writerow(["" if v is None else v for v in row])
        n += 1
        if n % 200 == 0:
            yield buf.getvalue()
            buf.seek(0)
            buf.truncate()
    yield buf.getvalue()


def _cut(value: float | None, digits: int) -> float | None:
    """Cắt bớt (không làm tròn) PM về `digits` chữ số thập phân.

    AQI cắt PM2.5 về 1 và PM10 về 0 chữ số trước khi tra bảng (src.aqi), nên cắt ở chữ số mịn hơn thì AQI tính lại
    từ cột pm2_5/pm10 của CSV vẫn đúng bằng cột AQI; làm tròn thì không (vd 12.099 → 12.1 làm AQI 50 thành 51).
    Cộng 1e-9 chống sai số nhị phân như src.aqi (vd 12.1 × 100 = 1209.9999…).
    """
    if value is None:
        return None
    scale = 10**digits
    return math.floor(value * scale + 1e-9) / scale


def _r(value: float | None, digits: int) -> float | int | None:
    if value is None:
        return None
    return round(value) if digits == 0 else round(value, digits)
