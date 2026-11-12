"""Dựng dữ liệu theo giờ để xuất (dùng chung cho Admin `export.csv` và API công khai `stations/{code}/hourly`).

PM cắt bớt (không làm tròn) để AQI tính lại từ file khớp cột AQI; nhiệt độ/độ ẩm làm tròn bình thường.
"""

import csv
import io
import math
from collections.abc import AsyncIterator
from datetime import datetime

from app.core.db import get_sessionmaker
from app.core.timeutil import to_local
from app.modules.hourly import service as hourly

HOUR_COLUMNS = ["time", "AQI", "pm10", "pm2_5", "Humidity", "Temperature"]  # đúng thứ tự cột của dataset.csv


def cut(value: float | None, digits: int) -> float | None:
    """Cắt bớt (không làm tròn) PM về `digits` chữ số thập phân.

    AQI cắt PM2.5 về 1 và PM10 về 0 chữ số trước khi tra bảng (src.aqi), nên cắt ở chữ số mịn hơn thì AQI tính lại
    từ cột pm2_5/pm10 vẫn đúng bằng cột AQI; làm tròn thì không (vd 12.099 → 12.1 làm AQI 50 thành 51).
    Cộng 1e-9 chống sai số nhị phân như src.aqi (vd 12.1 × 100 = 1209.9999…).
    """
    if value is None:
        return None
    scale = 10**digits
    return math.floor(value * scale + 1e-9) / scale


def rounded(value: float | None, digits: int) -> float | int | None:
    if value is None:
        return None
    return round(value) if digits == 0 else round(value, digits)


def hour_values(h) -> dict:
    """Một giờ (NodeHourly) → giá trị xuất: AQI, PM đã cắt bớt, độ ẩm/nhiệt độ đã làm tròn."""
    return {
        "hour_end": h.hour_end,
        "aqi": h.aqi,
        "pm25": cut(h.pm25_avg, 2),
        "pm10": cut(h.pm10_avg, 1),
        "humidity": rounded(h.humidity_avg, 0),
        "temperature": rounded(h.temperature_avg, 1),
    }


async def hour_rows(node_id: int, start: datetime, end: datetime, *, closed_only: bool = False) -> AsyncIterator[list]:
    """Từng giờ theo schema dataset.csv: `time` = nhãn giờ (hour_end) theo giờ Việt Nam, không kèm múi giờ."""
    async with get_sessionmaker()() as session:
        async for h in hourly.stream_hours(session, node_id, start, end, closed_only=closed_only):
            v = hour_values(h)
            yield [to_local(v["hour_end"]).strftime("%Y-%m-%dT%H:%M:%S"), v["aqi"], v["pm10"], v["pm25"],
                   v["humidity"], v["temperature"]]  # fmt: skip


async def csv_stream(header: list[str], rows: AsyncIterator[list]) -> AsyncIterator[str]:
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
