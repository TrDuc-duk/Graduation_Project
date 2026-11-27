"""Thời tiết qua backend: server Open-Meteo giả bằng httpx.MockTransport (không gọi Internet trong test)."""

import logging

import httpx
import pytest

from app.core.config import get_settings
from app.modules.weather import service as weather
from tests.integration.helpers import add_gateway, execute
from tests.integration.test_public_api import HN, station

URL = "/api/v1/public/stations/ST001/weather"
CURRENT = {
    "time": 1_791_098_400,  # 2026-10-04T07:20:00Z
    "interval": 900,
    "temperature_2m": 29.04,
    "apparent_temperature": 33.46,
    "relative_humidity_2m": 78,
    "is_day": 1,
    "precipitation": 0.4,
    "weather_code": 61,
    "cloud_cover": 87,
    "wind_speed_10m": 2.14,
    "wind_direction_10m": 359.6,
    "wind_gusts_10m": 5.27,
    "uv_index": 5.5,
}


class FakeOpenMeteo:
    """Open-Meteo giả: ghi lại request, trả theo `mode` (ok | error | timeout | garbage | missing)."""

    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.mode = "ok"
        self.current = dict(CURRENT)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.mode == "timeout":
            raise httpx.ReadTimeout("chậm", request=request)
        if self.mode == "error":
            return httpx.Response(500, json={"reason": "lỗi"})
        if self.mode == "garbage":
            return httpx.Response(200, text="không phải JSON")
        if self.mode == "missing":
            return httpx.Response(200, json={"current": {"time": 1}})
        return httpx.Response(200, json={"current": self.current})


@pytest.fixture
async def meteo(db, monkeypatch):
    """Bật thời tiết với server giả; ST001 ở Bách Khoa."""
    add_gateway(db)
    station(db, 1, HN)
    monkeypatch.setenv("WEATHER_ENABLED", "true")
    get_settings.cache_clear()
    fake = FakeOpenMeteo()
    await weather.use_transport(httpx.MockTransport(fake))
    yield fake
    await weather.use_transport(None)
    get_settings.cache_clear()


async def test_disabled_by_setting(client, db, monkeypatch):
    add_gateway(db)
    station(db, 1, HN)
    monkeypatch.setenv("WEATHER_ENABLED", "false")
    get_settings.cache_clear()
    try:
        r = await client.get(URL)
    finally:
        get_settings.cache_clear()
    assert r.status_code == 503 and r.json()["error"]["code"] == "WEATHER_DISABLED"


async def test_current_weather_fields_and_request(client, meteo, caplog):
    caplog.set_level(logging.DEBUG)
    r = await client.get(URL, headers={"Accept-Language": "en"})
    assert r.status_code == 200
    assert r.json() == {
        "condition": "light_rain",
        "is_day": True,
        "temperature": 29.0,
        "apparent_temperature": 33.5,
        "humidity": 78,
        "cloud_cover": 87,
        "precipitation": 0.4,
        "precipitation_minutes": 15,
        "wind_speed": 2.1,
        "wind_gusts": 5.3,
        "wind_direction": 0,  # 359,6° làm tròn thành 360° = hướng Bắc
        "uv_index": 6,  # 5,5 làm tròn lên (không làm tròn về số chẵn)
        "uv_level": "high",
        "observed_at": "2026-10-04T14:20:00+07:00",
        "source": "open-meteo",
    }
    [req] = meteo.requests
    q = dict(req.url.params)
    assert (q["latitude"], q["longitude"], q["wind_speed_unit"]) == (str(HN[0]), str(HN[1]), "ms")
    assert set(q["current"].split(",")) >= {"weather_code", "uv_index", "wind_gusts_10m", "wind_direction_10m"}


async def test_missing_values_stay_null(client, meteo):
    meteo.current.update(uv_index=None, wind_direction_10m=None, weather_code=None, wind_gusts_10m=None)
    body = (await client.get(URL)).json()
    assert (body["uv_index"], body["uv_level"], body["wind_direction"], body["wind_gusts"]) == (None, None, None, None)
    assert body["condition"] == "unknown"


async def test_cache_by_coordinates(client, db, meteo, monkeypatch):
    """Cùng tọa độ trong TTL chỉ gọi một lần (kể cả khác ngôn ngữ); hết hạn hoặc đổi vị trí thì gọi lại."""
    clock = [1000.0]
    monkeypatch.setattr(weather, "_monotonic", lambda: clock[0])
    await client.get(URL)
    await client.get(URL, params={"lang": "en"})
    assert len(meteo.requests) == 1
    clock[0] += get_settings().weather_cache_ttl_s + 1
    await client.get(URL)
    assert len(meteo.requests) == 2
    execute(db, "UPDATE nodes SET geom = ST_SetSRID(ST_MakePoint(105.9, 21.1), 4326)")
    await client.get(URL)
    assert len(meteo.requests) == 3


@pytest.mark.parametrize("mode", ["error", "timeout", "garbage", "missing"])
async def test_upstream_failure_is_503(client, meteo, mode):
    meteo.mode = mode
    r = await client.get(URL)
    assert r.status_code == 503 and r.json()["error"]["code"] == "WEATHER_UNAVAILABLE"
    # Thẻ thời tiết lỗi không làm hỏng chi tiết trạm
    assert (await client.get("/api/v1/public/stations/ST001")).status_code == 200


async def test_unknown_station(client, meteo):
    assert (await client.get("/api/v1/public/stations/ST404/weather")).status_code == 404
    assert meteo.requests == []
