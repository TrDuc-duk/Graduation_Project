"""Gọi Open-Meteo lấy thời tiết hiện tại (miễn phí, không cần API key). Chỉ backend gọi, trình duyệt thì không."""

import logging

import httpx

log = logging.getLogger(__name__)
logging.getLogger("httpx").setLevel(logging.WARNING)  # không ghi từng URL gọi ra ngoài vào log

BASE_URL = "https://api.open-meteo.com/v1/forecast"
TIMEOUT_S = 5.0  # gọi dịch vụ ngoài luôn có timeout 5 giây (backend_design 14.4)
CURRENT_FIELDS = (
    "temperature_2m", "apparent_temperature", "relative_humidity_2m", "is_day", "precipitation", "weather_code",
    "cloud_cover", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "uv_index",
)  # fmt: skip


class WeatherUnavailable(Exception):
    """Open-Meteo lỗi, quá thời gian hoặc trả dữ liệu không đọc được."""


class WeatherClient:
    """Client HTTP dùng chung một kết nối; `transport` chỉ truyền trong test (httpx.MockTransport)."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._http = httpx.AsyncClient(timeout=TIMEOUT_S, transport=transport)

    async def fetch(self, lat: float, lng: float) -> dict:
        """Khối `current` của Open-Meteo tại (lat, lng): gió tính bằng m/s, thời điểm là Unix time (giây, UTC)."""
        params = {
            "latitude": lat,
            "longitude": lng,
            "current": ",".join(CURRENT_FIELDS),
            "wind_speed_unit": "ms",
            "timeformat": "unixtime",
            "timezone": "GMT",
        }
        try:
            r = await self._http.get(BASE_URL, params=params)
            r.raise_for_status()
            current = r.json()["current"]
            missing = [f for f in ("time", "interval", *CURRENT_FIELDS) if f not in current]
            if missing:
                raise KeyError(missing[0])
            return current
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            log.warning("Open-Meteo lỗi: %s (HTTP %s)", type(exc).__name__, status)
            raise WeatherUnavailable from None

    async def close(self) -> None:
        """Đóng kết nối HTTP (gọi khi tắt ứng dụng)."""
        await self._http.aclose()
