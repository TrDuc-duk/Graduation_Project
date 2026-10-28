"""API Admin đọc dữ liệu thiết bị (backend_design 11.8, 12.4 A3/A6): chờ duyệt, số đo thô, chuỗi pin, nhật ký
telemetry.

Nằm ở telemetry vì đọc bảng của telemetry (số đo, ingest_batches); thông tin thiết bị đọc qua `devices`.
"""

from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import params, timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.auth.deps import CurrentActor, lang_of
from app.modules.devices import service as devices
from app.modules.telemetry import service
from app.modules.telemetry.models import IngestBatch, Measurement
from app.modules.telemetry.qc import QcFlag

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1)]
NodeId = Annotated[int, Path(ge=1)]
From = Annotated[datetime | None, Query(alias="from")]
READINGS_MAX = timedelta(days=31)  # số đo giữ 90 ngày; mỗi lần xem tối đa 31 ngày
BATTERY_MAX = timedelta(days=90)


@router.get("/devices/pending")
async def pending_devices(_: CurrentActor) -> dict:
    """Gateway và node chờ duyệt: lần thấy đầu/cuối, số bản ghi đã lưu (đang cách ly), IP, payload mẫu."""

    async def work(s):
        gateways = [g for g in await devices.list_gateways(s) if g.status == "pending"]
        nodes = [n for n in await devices.list_nodes(s) if n.status == "pending"]
        gw_counts = await service.measurement_counts(s, "gateway_id", [g.id for g in gateways])
        node_counts = await service.measurement_counts(s, "node_id", [n.id for n in nodes])
        samples = {g.id: await service.latest_batch(s, g.id) for g in gateways}
        return gateways, nodes, gw_counts, node_counts, samples

    gateways, nodes, gw_counts, node_counts, samples = await run_in_transaction(work)
    return {
        "gateways": [
            {"id": g.id, "name": g.name, "location_desc": g.location_desc, "registered_via": g.registered_via,
             "created_at": _t(g.created_at), "first_data_at": _t(g.first_data_at), "last_seen_at": _t(g.last_seen_at),
             "last_ip": str(g.last_ip) if g.last_ip else None, "sends_msg_id": g.sends_msg_id,
             "records": gw_counts.get(g.id, (0, None))[0],
             "sample_payload": samples[g.id].payload if samples[g.id] else None}
            for g in gateways
        ],
        "nodes": [
            {"id": n.id, "station_code": n.station_code, "device_code": n.device_code, "name": n.name,
             "registered_via": n.registered_via, "home_gateway_id": n.home_gateway_id,
             "last_gateway_id": n.last_gateway_id, "first_data_at": _t(n.first_data_at),
             "last_heard_at": _t(n.last_heard_at), "records": node_counts.get(n.id, (0, None))[0],
             "last_measured_at": _t(node_counts.get(n.id, (0, None))[1])}
            for n in nodes
        ],
    }  # fmt: skip


@router.get("/nodes/{node_id}/readings")
async def node_readings(
    node_id: NodeId,
    _: CurrentActor,
    request: Request,
    from_: From = None,
    to: datetime | None = None,
    page: Page = 1,
    page_size: Annotated[int, Query(ge=1, le=500)] = 100,
) -> dict:
    """Số đo thô của node, mới → cũ, kể cả bản bị loại khỏi tổng hợp (kèm tên cờ QC); mặc định 24 giờ gần nhất."""
    start, end = params.time_range(lang_of(request), from_, to, timedelta(hours=24), READINGS_MAX)

    async def work(s: AsyncSession):
        await _node_or_404(s, request, node_id)
        return await service.admin_readings(s, node_id, start, end, page, page_size)

    items, total = await run_in_transaction(work)
    return {"from": _t(start), "to": _t(end), "items": [reading_out(m) for m in items], "page": page,
            "page_size": page_size, "total": total}  # fmt: skip


@router.get("/nodes/{node_id}/battery")
async def node_battery(
    node_id: NodeId, _: CurrentActor, request: Request, from_: From = None, to: datetime | None = None
) -> dict:
    """Chuỗi pin dạng cột từ số đo dùng được; mặc định 7 ngày, > 2 ngày thì trung bình theo giờ."""
    start, end = params.time_range(lang_of(request), from_, to, timedelta(days=7), BATTERY_MAX)

    async def work(s: AsyncSession):
        await _node_or_404(s, request, node_id)
        return await service.battery_series(s, node_id, start, end)

    points = await run_in_transaction(work)
    return {"from": _t(start), "to": _t(end), "resolution": "raw" if end - start <= timedelta(days=2) else "hour",
            "time": [_t(p.time) for p in points], "battery": [round(p.battery, 1) for p in points]}  # fmt: skip


@router.get("/ingest/batches")
async def ingest_batches(
    _: CurrentActor,
    request: Request,
    gateway_id: Annotated[str | None, Query(max_length=15)] = None,
    kind: Literal["telemetry", "heartbeat", "provision"] | None = None,
    status: Literal["ok", "partial", "error"] | None = None,
    stale: bool | None = None,
    from_: From = None,
    to: datetime | None = None,
    page: Page = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict:
    """Nhật ký telemetry (14 ngày gần nhất), mới → cũ; `stale=true` lọc batch nghi chứa dữ liệu cũ."""
    start = timeutil.as_utc(from_) if from_ else None
    end = timeutil.as_utc(to) if to else None
    if start and end and start >= end:
        raise params.bad_range(lang_of(request))
    items, total = await run_in_transaction(
        lambda s: service.search_batches(s, page, page_size, gateway_id=gateway_id, kind=kind, status=status,
                                         stale=stale, start=start, end=end)
    )  # fmt: skip
    return {"items": [batch_out(b) for b in items], "page": page, "page_size": page_size, "total": total}


@router.get("/ingest/batches/{batch_id}")
async def ingest_batch(batch_id: Annotated[int, Path(ge=1)], _: CurrentActor, request: Request) -> dict:
    """Một batch kèm payload gốc (đã bỏ secret) và các số đo đã lưu từ nó."""
    found = await run_in_transaction(lambda s: service.batch_detail(s, batch_id))
    if found is None:
        raise AppError("BATCH_NOT_FOUND", 404, t("errors.BATCH_NOT_FOUND", lang_of(request)))
    batch, measurements = found
    return {**batch_out(batch), "payload": batch.payload, "measurements": [reading_out(m) for m in measurements]}


@router.get("/gateways/{gateway_id}/batches")
async def gateway_batches(
    gateway_id: Annotated[str, Path(max_length=15)],
    _: CurrentActor,
    request: Request,
    page: Page = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict:
    """Các batch gần đây của một Gateway."""

    async def work(s: AsyncSession):
        if await devices.get_gateway(s, gateway_id) is None:
            raise AppError("GATEWAY_NOT_FOUND", 404, t("errors.GATEWAY_NOT_FOUND", lang_of(request)))
        return await service.search_batches(s, page, page_size, gateway_id=gateway_id, kind=None, status=None,
                                            stale=None, start=None, end=None)  # fmt: skip

    items, total = await run_in_transaction(work)
    return {"items": [batch_out(b) for b in items], "page": page, "page_size": page_size, "total": total}


# ---------- tiện ích ----------


async def _node_or_404(session: AsyncSession, request: Request, node_id: int) -> None:
    if await devices.get_node(session, node_id) is None:
        raise AppError("NODE_NOT_FOUND", 404, t("errors.NODE_NOT_FOUND", lang_of(request)))


def reading_out(m: Measurement) -> dict:
    """Một số đo thô cho Admin: giá trị, các mốc thời gian, Gateway, cờ QC (số và tên)."""
    return {
        "id": m.id, "measured_at": _t(m.measured_at), "received_at": _t(m.received_at),
        "trusted_at": _t(m.trusted_at), "superseded_at": _t(m.superseded_at), "time_source": m.time_source,
        "max_age_s": m.max_age_s, "gateway_id": m.gateway_id, "batch_id": m.batch_id, "msg_id": m.msg_id,
        "pm25": m.pm25, "pm10": m.pm10, "co2": m.co2, "tvoc": m.tvoc, "temperature": m.temperature,
        "humidity": m.humidity, "battery": m.battery_pct, "aqi_instant": m.aqi_instant, "qc_flags": m.qc_flags,
        "qc": flag_names(m.qc_flags),
    }  # fmt: skip


def batch_out(b: IngestBatch) -> dict:
    """Tóm tắt một batch (không kèm payload)."""
    return {
        "id": b.id, "received_at": _t(b.received_at), "kind": b.kind, "gateway_id": b.gateway_id,
        "remote_ip": str(b.remote_ip) if b.remote_ip else None, "http_status": b.http_status,
        "item_count": b.item_count, "accepted": b.accepted, "duplicates": b.duplicates, "superseded": b.superseded,
        "heartbeats": b.heartbeats, "rejected": b.rejected, "has_msg_id": b.has_msg_id,
        "stale_suspected": b.stale_suspected, "stale_reason": b.stale_reason, "possible_age_s": b.possible_age_s,
        "error": b.error, "processing_ms": b.processing_ms, "attempts": b.attempts,
    }  # fmt: skip


def flag_names(flags: int) -> list[str]:
    """Tên các cờ QC đang bật, theo thứ tự bit: 4864 → ['UNTRUSTED_GATEWAY', 'TIME_UNRELIABLE', 'SUPERSEDED']."""
    return [f.name for f in QcFlag if flags & f]


def _t(value):
    return timeutil.iso_local(value) if value else None
