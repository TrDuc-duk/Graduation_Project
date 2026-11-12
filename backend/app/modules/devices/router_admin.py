"""API Admin thiết bị `/api/v1/admin/{nodes, gateways, lora-networks}` (backend_design 11.8, P7).

`admin` và `operator` đều duyệt, sửa, ngưng hoạt động thiết bị; chỉ `admin` xóa hẳn node và quản lý mạng LoRa.
`{id}` của node là `nodes.id`; kèm `station_code` (công khai) và `device_code` (firmware) để đối chiếu.
"""

from collections.abc import Awaitable, Callable
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.auth.deps import AdminOnly, CurrentActor, lang_of
from app.modules.devices import admin, keys, service
from app.modules.devices.admin import DeviceRuleError, Who
from app.modules.devices.models import Gateway, LoraNetwork, Node, NodeSensor
from app.modules.devices.schemas import (
    GatewayApproveIn,
    GatewayPatchIn,
    NetworkCreateIn,
    NetworkPatchIn,
    NodeApproveIn,
    NodeCreateIn,
    NodeInfo,
    SensorPatchIn,
)

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=200)]
NodeId = Annotated[int, Path(ge=1)]
GatewayId = Annotated[str, Path(max_length=15)]


async def _run[T](request: Request, fn: Callable[[AsyncSession], Awaitable[T]]) -> T:
    """Chạy thao tác trong một transaction; lỗi vòng đời thiết bị → lỗi API có mã ổn định."""
    try:
        return await run_in_transaction(fn)
    except DeviceRuleError as exc:
        raise AppError(
            exc.code, exc.status, t(f"errors.{exc.code}", lang_of(request), **exc.details), exc.details
        ) from None


def _who(actor) -> Who:
    return Who(actor.user.id, actor.user.username, actor.ip)


# ---------- node ----------


@router.get("/nodes")
async def list_nodes(
    _: CurrentActor,
    status: Literal["pending", "active", "maintenance", "retired"] | None = None,
    connectivity: Literal["online", "offline", "unknown"] | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    """Danh sách node; `q` tìm theo tên, mã trạm, mã thiết bị."""
    items, total = await run_in_transaction(lambda s: admin.search_nodes(s, status, connectivity, q, page, page_size))
    return {
        "items": [node_out(r.Node, r.lat, r.lng) for r in items],
        "page": page,
        "page_size": page_size,
        "total": total,
    }


@router.post("/nodes", status_code=201)
async def create_node(body: NodeCreateIn, actor: CurrentActor, request: Request) -> dict:
    """Đăng ký trước node với địa chỉ LoRa cụ thể (kiểm tra trùng và thời gian cách ly)."""

    async def work(s):
        network_id = body.lora_network_id or await service.default_network_id(s)
        fields = body.fields()
        fields.pop("lora_addr", None)
        fields.pop("lora_network_id", None)
        node = await admin.create_node(s, _who(actor), network_id, body.lora_addr, fields, body.latitude,
                                       body.longitude, timeutil.now())  # fmt: skip
        return await admin.node_row(s, node.id)

    row = await _run(request, work)
    return node_out(row.Node, row.lat, row.lng)


@router.get("/nodes/{node_id}")
async def get_node(node_id: NodeId, _: CurrentActor, request: Request) -> dict:
    """Chi tiết node: thông tin, cảm biến, Gateway từng chuyển tiếp."""

    async def work(s):
        row = await admin.node_row(s, node_id)
        return row, await admin.node_sensors(s, node_id), await admin.node_links(s, node_id)

    row, sensors, links = await _run(request, work)
    return {
        **node_out(row.Node, row.lat, row.lng),
        "sensors": [sensor_out(x) for x in sensors],
        "gateways": [
            {"gateway_id": x.gateway_id, "first_seen_at": _t(x.first_seen_at), "last_seen_at": _t(x.last_seen_at),
             "packet_count": x.packet_count}
            for x in links
        ],
    }  # fmt: skip


@router.patch("/nodes/{node_id}")
async def update_node(node_id: NodeId, body: NodeInfo, actor: CurrentActor, request: Request) -> dict:
    """Sửa tên, tọa độ (di dời có audit), khu vực, chu kỳ, nguồn điện, cờ công khai/dự báo."""

    async def work(s):
        await admin.update_node(s, _who(actor), node_id, body.fields(), body.latitude, body.longitude,
                                body.position_set())  # fmt: skip
        return await admin.node_row(s, node_id)

    row = await _run(request, work)
    return node_out(row.Node, row.lat, row.lng)


@router.post("/nodes/{node_id}/approve")
async def approve_node(node_id: NodeId, body: NodeApproveIn, actor: CurrentActor, request: Request) -> dict:
    """Duyệt node pending (A3): thông tin trạm, vị trí trên bản đồ, môi trường, nguồn điện, chu kỳ, cờ."""

    async def work(s):
        await admin.approve_node(s, _who(actor), node_id, body.fields(), body.latitude, body.longitude, timeutil.now())
        return await admin.node_row(s, node_id)

    row = await _run(request, work)
    return node_out(row.Node, row.lat, row.lng)


@router.post("/nodes/{node_id}/retire")
async def retire_node(node_id: NodeId, actor: CurrentActor, request: Request) -> dict:
    """Ngưng hoạt động node (D2b), giữ dữ liệu."""

    async def work(s):
        await admin.retire_node(s, _who(actor), node_id, timeutil.now())
        return await admin.node_row(s, node_id)

    row = await _run(request, work)
    return node_out(row.Node, row.lat, row.lng)


@router.delete("/nodes/{node_id}")
async def delete_node(node_id: NodeId, actor: AdminOnly, request: Request) -> dict:
    """Xóa hẳn node chưa từng có dữ liệu (chỉ admin)."""
    await _run(request, lambda s: admin.delete_node(s, _who(actor), node_id))
    return {"ok": True}


@router.get("/nodes/{node_id}/coverage")
async def node_coverage(node_id: NodeId, _: CurrentActor, request: Request) -> dict:
    """Gợi ý Gateway phủ sóng: Gateway có tọa độ trong bán kính 800 m quanh node (PostGIS, geography)."""
    row, near = await _run(request, lambda s: admin.node_coverage(s, node_id))
    return {
        "radius_m": admin.COVERAGE_RADIUS_M, "has_position": row.lat is not None,
        "gateways": [{"id": g.id, "name": g.name, "status": g.status, "distance_m": round(g.distance_m, 1)}
                     for g in near],
    }  # fmt: skip


@router.get("/nodes/{node_id}/sensors")
async def list_sensors(node_id: NodeId, _: CurrentActor, request: Request) -> list[dict]:
    async def work(s):
        await admin.node_row(s, node_id)
        return await admin.node_sensors(s, node_id)

    return [sensor_out(x) for x in await _run(request, work)]


@router.patch("/nodes/{node_id}/sensors/{sensor}")
async def update_sensor(
    node_id: NodeId, sensor: Literal["pms7003", "aht10", "ccs811"], body: SensorPatchIn, actor: CurrentActor,
    request: Request,
) -> dict:  # fmt: skip
    """Bật/tắt cảm biến, ghi chú."""
    fields = body.model_dump(exclude_unset=True)
    return sensor_out(await _run(request, lambda s: admin.update_sensor(s, _who(actor), node_id, sensor, fields)))


# ---------- Gateway ----------


@router.get("/gateways")
async def list_gateways(
    _: CurrentActor,
    status: Literal["pending", "active", "disabled", "retired"] | None = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    items, total = await run_in_transaction(lambda s: admin.search_gateways(s, status, page, page_size))
    return {"items": [gateway_out(r.Gateway, r.lat, r.lng) for r in items], "page": page, "page_size": page_size,
            "total": total}  # fmt: skip


@router.get("/gateways/{gateway_id}")
async def get_gateway(gateway_id: GatewayId, _: CurrentActor, request: Request) -> dict:
    row = await _run(request, lambda s: admin.gateway_row(s, gateway_id))
    return gateway_out(row.Gateway, row.lat, row.lng)


@router.patch("/gateways/{gateway_id}")
async def update_gateway(gateway_id: GatewayId, body: GatewayPatchIn, actor: CurrentActor, request: Request) -> dict:
    """Sửa tên, mô tả vị trí, tọa độ, mạng LoRa; `status: disabled` để từ chối/tạm dừng."""

    async def work(s):
        await admin.update_gateway(s, _who(actor), gateway_id, body.fields(), body.latitude, body.longitude,
                                   body.position_set())  # fmt: skip
        return await admin.gateway_row(s, gateway_id)

    row = await _run(request, work)
    return gateway_out(row.Gateway, row.lat, row.lng)


@router.post("/gateways/{gateway_id}/approve")
async def approve_gateway(gateway_id: GatewayId, body: GatewayApproveIn, actor: CurrentActor, request: Request) -> dict:
    """Duyệt Gateway: bỏ cờ cách ly dữ liệu đã nhận và tính lại các giờ liên quan (qua outbox)."""

    async def work(s):
        await admin.approve_gateway(s, _who(actor), gateway_id, body.fields(), body.latitude, body.longitude,
                                    timeutil.now())  # fmt: skip
        return await admin.gateway_row(s, gateway_id)

    row = await _run(request, work)
    return gateway_out(row.Gateway, row.lat, row.lng)


@router.post("/gateways/{gateway_id}/retire")
async def retire_gateway(gateway_id: GatewayId, actor: CurrentActor, request: Request) -> dict:
    async def work(s):
        await admin.retire_gateway(s, _who(actor), gateway_id, timeutil.now())
        return await admin.gateway_row(s, gateway_id)

    row = await _run(request, work)
    return gateway_out(row.Gateway, row.lat, row.lng)


@router.post("/gateways/{gateway_id}/key")
async def issue_gateway_key(gateway_id: GatewayId, actor: AdminOnly, request: Request) -> dict:
    """Cấp/cấp lại khóa riêng (chỉ admin): tăng phiên bản; Gateway chưa có claim thì mở cửa sổ nhận mã 30 phút."""

    async def work(s):
        await admin.issue_gateway_key(s, _who(actor), gateway_id, timeutil.now())
        return await admin.gateway_row(s, gateway_id)

    row = await _run(request, work)
    return gateway_out(row.Gateway, row.lat, row.lng)


@router.get("/gateways/{gateway_id}/nodes")
async def gateway_nodes(gateway_id: GatewayId, _: CurrentActor, request: Request) -> list[dict]:
    """Các node Gateway này từng chuyển tiếp (node_gateway_links)."""

    async def work(s):
        await admin.gateway_row(s, gateway_id)
        return await admin.gateway_links(s, gateway_id)

    return [
        {"node_id": n.id, "station_code": n.station_code, "device_code": n.device_code, "name": n.name,
         "status": n.status, "first_seen_at": _t(link.first_seen_at), "last_seen_at": _t(link.last_seen_at),
         "packet_count": link.packet_count}
        for link, n in await _run(request, work)
    ]  # fmt: skip


# ---------- mạng LoRa ----------


@router.get("/lora-networks")
async def list_networks(_: CurrentActor) -> list[dict]:
    return [network_out(n) for n in await run_in_transaction(admin.list_networks)]


@router.post("/lora-networks", status_code=201)
async def create_network(body: NetworkCreateIn, actor: AdminOnly, request: Request) -> dict:
    network = await _run(request, lambda s: admin.create_network(s, _who(actor), body.code, body.name, body.note))
    return network_out(network)


@router.patch("/lora-networks/{network_id}")
async def update_network(
    network_id: Annotated[int, Path(ge=1)], body: NetworkPatchIn, actor: AdminOnly, request: Request
) -> dict:
    fields = body.model_dump(exclude_unset=True)
    return network_out(await _run(request, lambda s: admin.update_network(s, _who(actor), network_id, fields)))


# ---------- dạng response ----------


def node_out(n: Node, lat: float | None, lng: float | None) -> dict:
    """Node cho Admin (có địa chỉ LoRa, pin, Gateway — chỉ Admin thấy)."""
    return {
        "id": n.id, "station_code": n.station_code, "device_code": n.device_code, "lora_network_id": n.lora_network_id,
        "lora_addr": n.lora_addr, "name": n.name, "district": n.district, "address": n.address, "latitude": lat,
        "longitude": lng, "environment": n.environment, "status": n.status, "registered_via": n.registered_via,
        "is_public": n.is_public, "forecast_enabled": n.forecast_enabled, "is_simulated": n.is_simulated,
        "power_source": n.power_source, "expected_interval_s": n.expected_interval_s,
        "interval_locked": n.interval_locked, "observed_interval_s": n.observed_interval_s,
        "effective_interval_s": service.effective_interval(n), "offline_after_s": n.offline_after_s,
        "connectivity": n.connectivity, "last_seen_at": _t(n.last_seen_at), "last_heard_at": _t(n.last_heard_at),
        "last_measurement_at": _t(n.last_measurement_at), "battery_pct": n.battery_pct,
        "lost_packets_24h": n.lost_packets_24h, "last_gateway_id": n.last_gateway_id,
        "home_gateway_id": n.home_gateway_id, "approved_at": _t(n.approved_at), "first_data_at": _t(n.first_data_at),
        "retired_at": _t(n.retired_at),
    }  # fmt: skip


def gateway_out(g: Gateway, lat: float | None, lng: float | None) -> dict:
    return {
        "id": g.id, "lora_network_id": g.lora_network_id, "name": g.name, "location_desc": g.location_desc,
        "latitude": lat, "longitude": lng, "status": g.status, "registered_via": g.registered_via,
        "connectivity": g.connectivity, "sends_msg_id": g.sends_msg_id, "last_seen_at": _t(g.last_seen_at),
        "last_heartbeat_at": _t(g.last_heartbeat_at), "last_telemetry_at": _t(g.last_telemetry_at),
        "telemetry_rejected_since": _t(g.telemetry_rejected_since), "last_ip": str(g.last_ip) if g.last_ip else None,
        "approved_at": _t(g.approved_at), "first_data_at": _t(g.first_data_at), "retired_at": _t(g.retired_at),
        "key": {  # khóa riêng (devices.keys): không bao giờ trả khóa hay hash claim
            "version": g.key_version, "has_claim": g.key_claim_hash is not None,
            "claim_window_until": _t(g.key_claim_window_until), "claimed_at": _t(g.key_claimed_at),
            "claimed_ip": str(g.key_claimed_ip) if g.key_claimed_ip else None,
            "delivered_at": _t(g.key_delivered_at), "confirmed_at": _t(g.key_confirmed_at), "counter": g.auth_counter,
            "master_ready": keys.master_ready(),
        },
    }  # fmt: skip


def sensor_out(x: NodeSensor) -> dict:
    return {"sensor": x.sensor, "enabled": x.enabled, "health": x.health, "last_ok_at": _t(x.last_ok_at),
            "last_error_at": _t(x.last_error_at), "error_streak": x.error_streak, "note": x.note}  # fmt: skip


def network_out(n: LoraNetwork) -> dict:
    return {"id": n.id, "code": n.code, "name": n.name, "note": n.note}


def _t(value):
    return timeutil.iso_local(value) if value else None
