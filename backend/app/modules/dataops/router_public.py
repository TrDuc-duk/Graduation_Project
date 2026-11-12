"""API dữ liệu công khai (quyết định 08/11/2026): số liệu trung bình giờ đã đóng của một trạm công khai, dạng JSON
hoặc CSV, để người dùng tải về hoặc gọi từ code. Không đăng nhập; chung giới hạn tần suất của API công khai.

Chỉ dữ liệu môi trường theo giờ (AQI, PM2.5, PM10, nhiệt độ, độ ẩm) — không có pin, Gateway, cờ chất lượng hay
số đo thô. Tối đa 31 ngày mỗi lần; CSV cùng schema `dataset.csv` và cùng cách cắt PM như bản xuất của Admin.
"""

from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query
from fastapi.responses import StreamingResponse

from app.core import params, timeutil
from app.core.aqi_scale import level_of
from app.core.db import get_sessionmaker, run_in_transaction
from app.core.errors import AppError
from app.core.i18n import language, t
from app.core.timeutil import to_local
from app.modules.dataops import export
from app.modules.hourly import service as hourly
from app.modules.stations import service as stations
from app.modules.stations.router import rate_limit

router = APIRouter(prefix="/public", tags=["public"], dependencies=[Depends(rate_limit)])

DEFAULT_RANGE = timedelta(days=7)
MAX_RANGE = timedelta(days=31)
UNITS = {"aqi": "", "pm25": "µg/m³", "pm10": "µg/m³", "temperature": "°C", "humidity": "%"}


@router.get("/stations/{code}/hourly", response_model=None)
async def hourly_data(
    code: Annotated[str, Path(max_length=16)],
    lang: Annotated[str, Depends(language)],
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: datetime | None = None,
    format_: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
) -> dict | StreamingResponse:
    """Trung bình giờ đã đóng của trạm trong (from, to] (mặc định 7 ngày gần nhất, tối đa 31 ngày).

    `from`/`to` ISO 8601; không kèm múi giờ thì hiểu là giờ Việt Nam. `format=csv` trả file đính kèm.
    """
    start, end = params.time_range(lang, from_, to, DEFAULT_RANGE, MAX_RANGE)
    station = await run_in_transaction(lambda s: stations.public_station(s, code, timeutil.now()))
    if station is None:
        raise AppError("STATION_NOT_FOUND", 404, t("errors.STATION_NOT_FOUND", lang, code=code))
    node = station.node

    if format_ == "csv":
        name = f"{node.station_code}_hourly_{to_local(start):%Y%m%d}-{to_local(end):%Y%m%d}.csv"
        return StreamingResponse(
            export.csv_stream(export.HOUR_COLUMNS, export.hour_rows(node.id, start, end, closed_only=True)),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
        )

    items = []
    async with get_sessionmaker()() as session:
        async for h in hourly.stream_hours(session, node.id, start, end, closed_only=True):
            v = export.hour_values(h)
            level = level_of(v["aqi"])
            items.append({**v, "hour_end": timeutil.iso_local(v["hour_end"]), "level": level.key if level else None})
    return {
        "station_id": node.station_code,
        "name": node.name,
        "is_simulated": node.is_simulated,
        "from": timeutil.iso_local(start),
        "to": timeutil.iso_local(end),
        "units": UNITS,
        "items": items,
    }
