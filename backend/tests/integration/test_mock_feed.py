"""Bơm dữ liệu mock vào trạm mô phỏng để XGBoost dự báo liên tục (`scripts.mock_hourly_feed`, quyết định 13/11/2026)."""

from datetime import datetime, timedelta

import pandas as pd
import pytest

from app.core import timeutil
from app.core.db import run_in_transaction
from app.modules.devices import service as devices
from scripts.import_hourly_csv import CsvImportError
from scripts.mock_hourly_feed import SeasonalSource, feed_once, read_hours, seconds_until_next, wanted_hours
from tests.conftest import T0
from tests.integration.conftest import MODELS
from tests.integration.helpers import add_node, rows, scalar

HOUR = timedelta(hours=1)


def write_csv(path, start: str, hours: int, base: float = 20.0):
    """CSV dạng dataset.csv: `hours` giờ liên tục từ `start` (giờ Việt Nam), PM tăng dần để phân biệt từng giờ."""
    times = pd.date_range(start, periods=hours, freq="h")
    pm25 = [base + i * 0.01 for i in range(hours)]
    df = pd.DataFrame({"time": times.strftime("%Y-%m-%dT%H:%M:%S"), "AQI": 60, "pm10": 40.0, "pm2_5": pm25,
                       "Humidity": 70, "Temperature": 28.5})  # fmt: skip
    df.to_csv(path, index=False)
    return path


@pytest.fixture
async def sim(db):
    node = await run_in_transaction(lambda s: devices.create_simulated_node(s, "Mô phỏng Hà Nội", 21.03, 105.85, None))
    return node


def test_seasonal_source_uses_same_day_hour_of_latest_year(tmp_path):
    rows = read_hours(write_csv(tmp_path / "d.csv", "2024-10-10T00:00", 24 * 7))
    rows += read_hours(write_csv(tmp_path / "e.csv", "2025-10-10T00:00", 24 * 7, base=50.0))
    src = SeasonalSource(rows)
    h = src.for_hour(datetime(2026, 10, 12, 7, 0, tzinfo=timeutil.UTC))  # 14:00 giờ VN
    assert h is not None and h.pm25 == pytest.approx(50.0 + (2 * 24 + 14) * 0.01)  # năm 2025, cùng ngày-giờ
    assert h.hour_end == datetime(2026, 10, 12, 7, 0, tzinfo=timeutil.UTC)
    assert src.for_hour(datetime(2026, 3, 1, 0, 0, tzinfo=timeutil.UTC)) is None  # không năm nào có → để trống
    hours = wanted_hours(src, datetime(2026, 10, 12, 7, 0, tzinfo=timeutil.UTC), 5)
    assert [x.hour_end.hour for x in hours] == [3, 4, 5, 6, 7] and hours[1].pm25 - hours[0].pm25 == pytest.approx(0.01)


async def test_fill_is_idempotent_and_only_simulated(tmp_path, db, clock, sim):
    src = SeasonalSource(read_hours(write_csv(tmp_path / "d.csv", "2025-10-01T00:00", 24 * 20)))
    line = await feed_once(sim.station_code, src, 120, False, T0)
    assert "thêm 120" in line
    assert scalar(db, "SELECT count(*) FROM node_hourly WHERE node_id = :n AND is_closed", n=sim.id) == 120
    last = scalar(db, "SELECT max(hour_end) FROM node_hourly WHERE node_id = :n", n=sim.id)
    assert last <= T0 and T0 - last < 2 * HOUR  # tới giờ đã chốt mới nhất
    assert "không đổi 120" in await feed_once(sim.station_code, src, 120, False, T0)
    clock.advance(hours=1)
    assert "thêm 1, cập nhật 0, không đổi 119" in await feed_once(sim.station_code, src, 120, False, T0 + HOUR)

    add_node(db, 7)  # trạm thật
    real = rows(db, "SELECT station_code FROM nodes WHERE NOT is_simulated")[0][0]
    with pytest.raises(CsvImportError, match="không phải trạm mô phỏng"):
        await feed_once(real, src, 120, False, T0)
    with pytest.raises(CsvImportError, match="Không có trạm"):
        await feed_once("ST999", src, 120, False, T0)


@pytest.mark.skipif(not (MODELS / "v1-no_fill").is_dir(), reason="chưa có bundle model")
async def test_feed_then_xgboost_forecast_ok(tmp_path, db, clock, sim, model):
    src = SeasonalSource(read_hours(write_csv(tmp_path / "d.csv", "2025-10-01T00:00", 24 * 20)))
    line = await feed_once(sim.station_code, src, 120, True, T0)
    assert line.endswith("dự báo: ok")
    [run] = rows(db, "SELECT status, trigger FROM forecast_runs WHERE node_id = :n", n=sim.id)
    assert (run.status, run.trigger) == ("ok", "manual")
    assert scalar(db, "SELECT count(*) FROM forecasts f JOIN forecast_runs r ON r.id = f.run_id WHERE r.node_id = :n",
                  n=sim.id) == 24  # fmt: skip


async def test_loop_waits_until_next_hour_closes(db):
    wait = await seconds_until_next(T0)
    assert 60 <= wait <= 3600 + 600
