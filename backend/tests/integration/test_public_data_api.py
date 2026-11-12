"""API dữ liệu công khai `/public/stations/{code}/hourly` (quyết định 08/11/2026): chỉ giờ đã đóng của trạm công khai,
JSON hoặc CSV đúng schema dataset.csv, tối đa 31 ngày, không lộ thông tin thiết bị."""

import csv
import io
from datetime import timedelta

from src.aqi import compute_aqi

from app.modules.hourly.aggregate import aqi_from_pm
from tests.conftest import T0
from tests.integration.helpers import execute
from tests.integration.test_public_api import HN, SENSITIVE_KEYS, station

URL = "/api/v1/public/stations"
HOUR = timedelta(hours=1)


def add_hour(db, node: int, hour_end, pm25: float, pm10: float, closed: bool = True) -> None:
    execute(
        db,
        "INSERT INTO node_hourly (node_id, hour_end, n_samples, n_pm25, n_pm10, n_temperature, n_humidity, n_co2, "
        "aqi, pm25_avg, pm10_avg, humidity_avg, temperature_avg, is_closed) "
        "VALUES (:n, :h, 4, 4, 4, 4, 4, 0, :aqi, :p25, :p10, 70.4, 30.06, :closed)",
        n=node, h=hour_end, aqi=aqi_from_pm(pm25, pm10), p25=pm25, p10=pm10, closed=closed,
    )  # fmt: skip


def iso(t) -> str:
    return t.isoformat()


async def test_json_only_closed_hours_with_cut_pm_and_level(client, db, clock):
    node = station(db, 1, HN, name="Bách Khoa")
    add_hour(db, node, T0 - 2 * HOUR, 12.099, 54.96)
    add_hour(db, node, T0 - HOUR, 35.49, 20.0)
    add_hour(db, node, T0, 80.0, 90.0, closed=False)  # giờ còn đang tính: không trả
    r = await client.get(f"{URL}/ST001/hourly", params={"lang": "en"})
    assert r.status_code == 200
    body = r.json()
    assert (body["station_id"], body["name"], body["units"]["pm25"]) == ("ST001", "Bách Khoa", "µg/m³")
    assert [i["hour_end"] for i in body["items"]] == ["2026-10-15T12:00:00+07:00", "2026-10-15T13:00:00+07:00"]
    first = body["items"][0]
    assert (first["pm25"], first["pm10"], first["aqi"], first["level"]) == (12.09, 54.9, 50, "good")
    assert (first["humidity"], first["temperature"]) == (70, 30.1)
    for item in body["items"]:
        assert int(compute_aqi(item["pm25"], item["pm10"])) == item["aqi"]
    keys = set(body) | {k for i in body["items"] for k in i}
    assert not keys & SENSITIVE_KEYS
    assert body["from"] == "2026-10-08T14:00:00+07:00" and body["to"] == "2026-10-15T14:00:00+07:00"  # mặc định 7 ngày


async def test_csv_matches_dataset_schema(client, db, clock):
    node = station(db, 1, HN)
    for i in range(3):
        add_hour(db, node, T0 - i * HOUR, 20.0 + i, 40.0)
    r = await client.get(f"{URL}/st001/hourly", params={"format": "csv", "from": iso(T0 - 5 * HOUR), "to": iso(T0)})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.headers["content-disposition"] == 'attachment; filename="ST001_hourly_20261015-20261015.csv"'
    rows = list(csv.DictReader(io.StringIO(r.text)))
    assert list(rows[0]) == ["time", "AQI", "pm10", "pm2_5", "Humidity", "Temperature"]
    assert [x["time"] for x in rows] == ["2026-10-15T12:00:00", "2026-10-15T13:00:00", "2026-10-15T14:00:00"]
    assert rows[0]["pm2_5"] == "22.0" and rows[-1]["AQI"] == str(int(compute_aqi(20.0, 40.0)))


async def test_errors(client, db, clock):
    hidden = station(db, 1, None)  # chưa có tọa độ → không công khai
    add_hour(db, hidden, T0, 10.0, 10.0)
    r = await client.get(f"{URL}/ST001/hourly")
    assert (r.status_code, r.json()["error"]["code"]) == (404, "STATION_NOT_FOUND")
    station(db, 2, HN)
    too_long = {"from": iso(T0 - timedelta(days=32)), "to": iso(T0)}
    r = await client.get(f"{URL}/ST002/hourly", params=too_long)
    assert (r.status_code, r.json()["error"]["code"], r.json()["error"]["details"]) == (422, "RANGE_TOO_LARGE",
                                                                                          {"max_days": 31})  # fmt: skip
    r = await client.get(f"{URL}/ST002/hourly", params={"from": iso(T0), "to": iso(T0 - HOUR)})
    assert (r.status_code, r.json()["error"]["code"]) == (422, "INVALID_PARAMS")
    r = await client.get(f"{URL}/ST002/hourly", params={"format": "xlsx"})
    assert (r.status_code, r.json()["error"]["code"]) == (422, "INVALID_PARAMS")


async def test_shares_public_rate_limit(client, db, monkeypatch):
    from app.core.config import get_settings

    station(db, 1, HN)
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_PER_MIN", "2")
    get_settings.cache_clear()
    try:
        codes = [(await client.get(f"{URL}/ST001/hourly")).status_code for _ in range(3)]
        assert codes == [200, 200, 429]
    finally:
        get_settings.cache_clear()
