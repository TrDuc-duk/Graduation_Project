"""Chuẩn hóa thời tiết Open-Meteo (hàm thuần, không gọi mạng, không cần DB)."""

from datetime import UTC, datetime

import pytest

from app.modules.weather.service import condition_of, normalize, uv_level

RAW = {
    "time": 1_791_098_400, "interval": 900, "temperature_2m": 31.26, "apparent_temperature": 36.04,
    "relative_humidity_2m": 64.5, "is_day": 1, "precipitation": 0.0, "weather_code": 1, "cloud_cover": 12,
    "wind_speed_10m": 3.46, "wind_direction_10m": 225, "wind_gusts_10m": 7.0, "uv_index": 10.49,
}  # fmt: skip


@pytest.mark.parametrize(
    ("uv", "level"), [(0, "low"), (2, "low"), (3, "moderate"), (5, "moderate"), (6, "high"), (7, "high"),
                      (8, "very_high"), (10, "very_high"), (11, "extreme"), (14, "extreme"), (None, None)],
)  # fmt: skip
def test_uv_level_follows_who_scale(uv, level):
    assert uv_level(uv) == level


@pytest.mark.parametrize(
    ("code", "condition"), [(0, "clear"), (1, "mainly_clear"), (2, "partly_cloudy"), (3, "overcast"), (48, "fog"),
                            (53, "drizzle"), (61, "light_rain"), (63, "rain"), (65, "heavy_rain"), (80, "showers"),
                            (82, "heavy_rain"), (75, "snow"), (95, "thunderstorm"), (4, "unknown"), (None, "unknown"),
                            ("61", "unknown")],
)  # fmt: skip
def test_condition_from_wmo_code(code, condition):
    assert condition_of(code) == condition


def test_normalize_rounds_and_classifies():
    out = normalize(RAW)
    assert out == {
        "condition": "mainly_clear", "is_day": True, "temperature": 31.3, "apparent_temperature": 36.0,
        "humidity": 65, "cloud_cover": 12, "precipitation": 0.0, "precipitation_minutes": 15,
        "wind_speed": 3.5, "wind_gusts": 7.0, "wind_direction": 225, "uv_index": 10, "uv_level": "very_high",
        "observed_at": datetime(2026, 10, 4, 7, 20, tzinfo=UTC), "source": "open-meteo",
    }  # fmt: skip


@pytest.mark.parametrize(("raw_uv", "uv", "level"), [(2.49, 2, "low"), (2.5, 3, "moderate"), (10.5, 11, "extreme")])
def test_uv_rounds_half_up_before_level(raw_uv, uv, level):
    out = normalize({**RAW, "uv_index": raw_uv})
    assert (out["uv_index"], out["uv_level"]) == (uv, level)


def test_night_and_north_wind():
    out = normalize({**RAW, "is_day": 0, "wind_direction_10m": 359.7})
    assert out["is_day"] is False and out["wind_direction"] == 0
