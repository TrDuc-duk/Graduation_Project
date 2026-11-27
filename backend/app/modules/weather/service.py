"""Thời tiết hiện tại theo tọa độ trạm (Open-Meteo), cache trong tiến trình theo tọa độ trong WEATHER_CACHE_TTL_S.

Khóa cache gồm tọa độ nên trạm đổi vị trí thì tự lấy dữ liệu mới. Không lưu DB. Dữ liệu được chuẩn hóa sang dạng
không phụ thuộc nhà cung cấp: trạng thái trời là một khóa cố định (web tự dịch), UV kèm mức theo thang WHO.
"""

import math
import time
from datetime import UTC, datetime

import httpx

from app.core.config import get_settings
from app.modules.weather.client import WeatherClient, WeatherUnavailable

__all__ = ["WeatherDisabled", "WeatherUnavailable", "condition_of", "current", "close", "use_transport", "uv_level"]

SOURCE = "open-meteo"

# Mã thời tiết WMO (Open-Meteo) → trạng thái trời hiển thị trên web
CONDITIONS = {
    0: "clear", 1: "mainly_clear", 2: "partly_cloudy", 3: "overcast",
    45: "fog", 48: "fog",
    51: "drizzle", 53: "drizzle", 55: "drizzle", 56: "drizzle", 57: "drizzle",
    61: "light_rain", 63: "rain", 65: "heavy_rain", 66: "light_rain", 67: "heavy_rain",
    80: "showers", 81: "showers", 82: "heavy_rain",
    71: "snow", 73: "snow", 75: "snow", 77: "snow", 85: "snow", 86: "snow",
    95: "thunderstorm", 96: "thunderstorm", 99: "thunderstorm",
}  # fmt: skip

# Thang UV của WHO: (chỉ số nhỏ nhất, mức)
UV_LEVELS = ((11, "extreme"), (8, "very_high"), (6, "high"), (3, "moderate"), (0, "low"))


class WeatherDisabled(Exception):
    """WEATHER_ENABLED=false: tính năng thời tiết tắt (vd môi trường test không ra Internet)."""


_client: WeatherClient | None = None
_transport: httpx.AsyncBaseTransport | None = None  # chỉ đặt trong test
_cache: dict[tuple[float, float], tuple[float, dict]] = {}
_monotonic = time.monotonic


async def current(lat: float, lng: float) -> dict:
    """Thời tiết hiện tại tại tọa độ trạm. Tắt → WeatherDisabled; Open-Meteo lỗi/timeout → WeatherUnavailable."""
    settings = get_settings()
    if not settings.weather_enabled:
        raise WeatherDisabled
    key = (round(lat, 5), round(lng, 5))
    hit = _cache.get(key)
    if hit and hit[0] > _monotonic():
        return hit[1]
    data = normalize(await _get_client().fetch(lat, lng))
    _cache[key] = (_monotonic() + settings.weather_cache_ttl_s, data)
    return data


def normalize(raw: dict) -> dict:
    """Khối `current` của Open-Meteo → dữ liệu trả cho web (số làm tròn, UV theo số nguyên như WHO công bố)."""
    uv = _half_up(raw["uv_index"])
    return {
        "condition": condition_of(raw["weather_code"]),
        "is_day": bool(raw["is_day"]),
        "temperature": _r(raw["temperature_2m"]),
        "apparent_temperature": _r(raw["apparent_temperature"]),
        "humidity": _half_up(raw["relative_humidity_2m"]),
        "cloud_cover": _half_up(raw["cloud_cover"]),
        "precipitation": _r(raw["precipitation"]),
        "precipitation_minutes": raw["interval"] // 60,  # lượng mưa tính trong khoảng này trước thời điểm đo
        "wind_speed": _r(raw["wind_speed_10m"]),
        "wind_gusts": _r(raw["wind_gusts_10m"]),
        "wind_direction": None if raw["wind_direction_10m"] is None else _half_up(raw["wind_direction_10m"]) % 360,
        "uv_index": uv,
        "uv_level": uv_level(uv),
        "observed_at": datetime.fromtimestamp(raw["time"], UTC),
        "source": SOURCE,
    }


def condition_of(code: int | None) -> str:
    """Trạng thái trời từ mã WMO; mã lạ hoặc thiếu → "unknown"."""
    return CONDITIONS.get(code, "unknown") if isinstance(code, int) else "unknown"


def uv_level(uv: int | None) -> str | None:
    """Mức UV theo WHO: thấp 0–2, trung bình 3–5, cao 6–7, rất cao 8–10, cực cao từ 11."""
    if uv is None:
        return None
    return next((level for low, level in UV_LEVELS if uv >= low), "low")


async def close() -> None:
    """Đóng client HTTP khi tắt ứng dụng; xóa cache."""
    global _client
    if _client is not None:
        await _client.close()
    _client = None
    _cache.clear()


async def use_transport(transport: httpx.AsyncBaseTransport | None) -> None:
    """Thay transport HTTP (test dùng httpx.MockTransport thay Open-Meteo thật)."""
    global _transport
    await close()
    _transport = transport


def _get_client() -> WeatherClient:
    """Client dùng chung cho cả tiến trình (tạo khi cần lần đầu)."""
    global _client
    if _client is None:
        _client = WeatherClient(_transport)
    return _client


def _r(value: float | None) -> float | None:
    """Làm tròn 1 chữ số thập phân, giữ None."""
    return None if value is None else round(value, 1)


def _half_up(value: float | None) -> int | None:
    """Làm tròn về số nguyên kiểu 0,5 → lên (round() của Python làm tròn về số chẵn: 2,5 → 2)."""
    return None if value is None else math.floor(value + 0.5)
