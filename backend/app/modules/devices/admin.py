"""Nghiệp vụ Admin cho thiết bị (backend_design 11.8, 12.4 A3/A5, D2b, P14, P15).

Mọi thao tác ghi đi kèm `audit.record` trong cùng transaction. Duyệt Gateway ghi outbox `gateway_approved` để
module ingest bỏ cách ly dữ liệu đã nhận và tính lại giờ (devices không đụng bảng số đo).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from geoalchemy2 import WKTElement
from sqlalchemy import Row
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import outbox, settings_store
from app.core.locks import address_key, node_address_locks
from app.modules.audit import service as audit
from app.modules.devices import keys, repository
from app.modules.devices.models import Gateway, LoraNetwork, Node, NodeSensor
from app.modules.devices.service import new_node


class DeviceRuleError(Exception):
    """Thao tác không hợp lệ theo vòng đời thiết bị; `code` là mã lỗi API, `status` là mã HTTP."""

    def __init__(self, code: str, status: int = 409, /, **details: object):
        super().__init__(code)
        self.code, self.status, self.details = code, status, details


@dataclass(frozen=True)
class Who:
    """Người thực hiện để ghi audit."""

    user_id: int
    username: str
    ip: str | None


# Trường được sửa qua PATCH /admin/nodes/{id} (schema từ chối trường lạ)
NODE_FIELDS = (
    "name", "district", "address", "environment", "power_source", "expected_interval_s", "interval_locked",
    "offline_after_s", "is_public", "forecast_enabled",
)  # fmt: skip


async def search_nodes(
    session: AsyncSession, status: str | None, connectivity: str | None, q: str | None, page: int, page_size: int
) -> tuple[list[Row], int]:
    """Danh sách node cho Admin (mọi trạng thái), phân trang."""
    return await repository.search_nodes(session, status, connectivity, q, (page - 1) * page_size, page_size)


async def node_row(session: AsyncSession, node_id: int) -> Row:
    """(Node, lat, lng) hoặc DeviceRuleError NODE_NOT_FOUND (404)."""
    row = await repository.node_with_position(session, node_id)
    if row is None:
        raise DeviceRuleError("NODE_NOT_FOUND", 404)
    return row


async def node_sensors(session: AsyncSession, node_id: int) -> list[NodeSensor]:
    return await repository.sensors_of(session, node_id)


COVERAGE_RADIUS_M = 800  # tầm LoRa thực đo trong Base (backend_design 3.2)


async def node_coverage(session: AsyncSession, node_id: int) -> tuple[Row, list[Row]]:
    """(node, các Gateway có tọa độ trong 800 m quanh node, gần → xa). Node chưa có tọa độ → danh sách rỗng."""
    row = await node_row(session, node_id)
    return row, await repository.gateways_near(session, node_id, COVERAGE_RADIUS_M)


async def node_links(session: AsyncSession, node_id: int) -> list:
    """Gateway từng chuyển tiếp gói của node."""
    return await repository.links_of_node(session, node_id)


async def create_node(
    session: AsyncSession, who: Who, network_id: int, addr: int, fields: dict, lat: float | None, lng: float | None,
    now: datetime,
) -> Node:  # fmt: skip
    """Đăng ký trước node với địa chỉ LoRa cụ thể: địa chỉ đang dùng hoặc đang cách ly → 409. Admin tạo nên active."""
    if await repository.get_network(session, network_id) is None:
        raise DeviceRuleError("NETWORK_NOT_FOUND", 404)
    await repository.lock_network(session, network_id)
    await node_address_locks(session, [address_key(network_id, addr)])
    if addr in await repository.live_addrs(session, network_id):
        raise DeviceRuleError("ADDRESS_TAKEN", 409, addr=addr)
    since = now - timedelta(days=await settings_store.get("address_quarantine_days"))
    if addr in await repository.quarantined_addrs(session, network_id, since):
        raise DeviceRuleError("ADDRESS_QUARANTINED", 409, addr=addr)
    node = await new_node(session, network_id, addr, fields.pop("name"), "admin", None, _point(lat, lng))
    _apply(node, fields)
    node.status, node.approved_at, node.approved_by = "active", now, who.user_id
    await session.flush()
    created = {"station_code": node.station_code, "name": node.name, "lora_addr": addr, "network_id": network_id}
    created.update(fields)
    await _audit(session, who, "node.create", node.id, {**created, "lat": lat, "lng": lng})
    return node


async def update_node(
    session: AsyncSession, who: Who, node_id: int, fields: dict, lat: float | None, lng: float | None,
    set_position: bool,
) -> Node:  # fmt: skip
    """Sửa thông tin node; đổi tọa độ (di dời) ghi audit kèm vị trí cũ/mới (backend_design 4.1)."""
    node, old_lat, old_lng = await _lock_node(session, node_id)
    changes = _diff(node, fields)
    _apply(node, fields)
    if set_position and (lat, lng) != (old_lat, old_lng):
        node.geom = _point(lat, lng)
        changes["position"] = {"old": [old_lat, old_lng], "new": [lat, lng]}
    _check_interval(node)
    await session.flush()
    if changes:
        await _audit(session, who, "node.update", node.id, changes)
    return node


async def approve_node(
    session: AsyncSession, who: Who, node_id: int, fields: dict, lat: float | None, lng: float | None, now: datetime
) -> Node:
    """Duyệt node `pending` → `active` (A3) cùng thông tin trạm; trạm chỉ lên trang công khai khi có tọa độ."""
    node, _, _ = await _lock_node(session, node_id)
    if node.status != "pending":
        raise DeviceRuleError("NODE_NOT_PENDING", 409, status=node.status)
    _apply(node, fields)
    if lat is not None and lng is not None:
        node.geom = _point(lat, lng)
    _check_interval(node)
    node.status, node.approved_at, node.approved_by = "active", now, who.user_id
    await session.flush()
    await _audit(session, who, "node.approve", node.id, {**fields, "lat": lat, "lng": lng})
    return node


async def retire_node(session: AsyncSession, who: Who, node_id: int, now: datetime) -> Node:
    """Ngưng hoạt động (D2b): giữ dữ liệu; địa chỉ LoRa được cấp lại sau thời gian cách ly."""
    node, _, _ = await _lock_node(session, node_id)
    if node.status == "retired":
        raise DeviceRuleError("NODE_RETIRED", 409)
    await node_address_locks(session, [address_key(node.lora_network_id, node.lora_addr)])
    old = node.status
    node.status, node.retired_at = "retired", now
    await session.flush()
    await _audit(session, who, "node.retire", node.id, {"status": {"old": old, "new": "retired"}})
    return node


async def delete_node(session: AsyncSession, who: Who, node_id: int) -> None:
    """Xóa hẳn node chưa từng có dữ liệu (`first_data_at` NULL, R30); đã có dữ liệu thì phải ngưng hoạt động.
    Node còn bản ghi ở module khác (lần chạy dự báo `no_data` của node active) → NODE_IN_USE, cũng ngưng hoạt động."""
    node, _, _ = await _lock_node(session, node_id)
    if node.first_data_at is not None:
        raise DeviceRuleError("NODE_HAS_DATA", 409)
    info = {"station_code": node.station_code, "device_code": node.device_code, "name": node.name}
    try:
        async with session.begin_nested():  # savepoint: bảng module khác còn tham chiếu (vd forecast_runs no_data)
            await session.delete(node)
            await session.flush()
    except IntegrityError:
        raise DeviceRuleError("NODE_IN_USE", 409) from None
    await _audit(session, who, "node.delete", node_id, info)


async def update_sensor(session: AsyncSession, who: Who, node_id: int, sensor: str, fields: dict) -> NodeSensor:
    """Bật/tắt cảm biến, ghi chú (tạo dòng nếu node chưa gửi số đo nào của cảm biến đó)."""
    await _lock_node(session, node_id)
    row = await repository.get_sensor(session, node_id, sensor)
    if row is None:
        row = NodeSensor(node_id=node_id, sensor=sensor, enabled=True, health="unknown", error_streak=0)
        session.add(row)
    changes = _diff(row, fields)
    _apply(row, fields)
    await session.flush()
    if changes:
        await _audit(session, who, "sensor.update", f"{node_id}:{sensor}", changes, entity_type="node_sensor")
    return row


# ---------- Gateway ----------


async def search_gateways(
    session: AsyncSession, status: str | None, page: int, page_size: int
) -> tuple[list[Row], int]:
    return await repository.search_gateways(session, status, (page - 1) * page_size, page_size)


async def gateway_row(session: AsyncSession, gateway_id: str) -> Row:
    row = await repository.gateway_with_position(session, gateway_id)
    if row is None:
        raise DeviceRuleError("GATEWAY_NOT_FOUND", 404)
    return row


async def gateway_links(session: AsyncSession, gateway_id: str) -> list[Row]:
    """Các node Gateway từng chuyển tiếp (node_gateway_links)."""
    return await repository.links_of_gateway(session, gateway_id)


async def update_gateway(
    session: AsyncSession, who: Who, gateway_id: str, fields: dict, lat: float | None, lng: float | None,
    set_position: bool,
) -> Gateway:  # fmt: skip
    """Sửa tên, mô tả vị trí, tọa độ, mạng LoRa; `status: disabled` để từ chối/tạm dừng (dữ liệu sau đó bị bỏ)."""
    gateway, old_lat, old_lng = await _lock_gateway(session, gateway_id)
    if fields.get("status") is not None and gateway.status == "retired":
        raise DeviceRuleError("GATEWAY_RETIRED", 409)
    if "lora_network_id" in fields and await repository.get_network(session, fields["lora_network_id"]) is None:
        raise DeviceRuleError("NETWORK_NOT_FOUND", 404)
    changes = _diff(gateway, fields)
    _apply(gateway, fields)
    if set_position and (lat, lng) != (old_lat, old_lng):
        gateway.geom = _point(lat, lng)
        changes["position"] = {"old": [old_lat, old_lng], "new": [lat, lng]}
    await session.flush()
    if changes:
        await _audit(session, who, "gateway.update", gateway.id, changes, entity_type="gateway")
    return gateway


async def approve_gateway(
    session: AsyncSession, who: Who, gateway_id: str, fields: dict, lat: float | None, lng: float | None,
    now: datetime,
) -> Gateway:  # fmt: skip
    """Duyệt Gateway `pending`/`disabled` → `active`; outbox `gateway_approved` bỏ cờ cách ly dữ liệu đã nhận (A3)."""
    gateway, _, _ = await _lock_gateway(session, gateway_id)
    if gateway.status not in ("pending", "disabled"):
        raise DeviceRuleError("GATEWAY_NOT_PENDING", 409, status=gateway.status)
    old = gateway.status
    _apply(gateway, fields)
    if lat is not None and lng is not None:
        gateway.geom = _point(lat, lng)
        fields = {**fields, "lat": lat, "lng": lng}
    gateway.status, gateway.approved_at, gateway.approved_by = "active", now, who.user_id
    if keys.enable_on_approve(gateway):  # đã có claim lúc đăng ký: Gateway lấy khóa ở request kế tiếp
        fields = {**fields, "key_version": 1}
    await session.flush()
    await outbox.publish(
        session, "gateway_approved", {"gateway_id": gateway.id, "approved_at": now.isoformat()},
        partition_key=f"gateway:{gateway.id}",
    )  # fmt: skip
    await _audit(session, who, "gateway.approve", gateway.id, {"status": {"old": old, "new": "active"}, **fields},
                 entity_type="gateway")  # fmt: skip
    return gateway


async def issue_gateway_key(session: AsyncSession, who: Who, gateway_id: str, now: datetime) -> Gateway:
    """Cấp/cấp lại khóa riêng cho Gateway đang hoạt động (cần GATEWAY_KEY_MASTER), ghi audit."""
    gateway, _, _ = await _lock_gateway(session, gateway_id)
    if not keys.master_ready():
        raise DeviceRuleError("KEY_MASTER_NOT_SET", 409)
    if gateway.status != "active":
        raise DeviceRuleError("GATEWAY_NOT_ACTIVE", 409, status=gateway.status)
    changes = keys.issue(gateway, now)
    await session.flush()
    await _audit(session, who, "gateway.key_issue", gateway.id, changes, entity_type="gateway")
    return gateway


async def retire_gateway(session: AsyncSession, who: Who, gateway_id: str, now: datetime) -> Gateway:
    """Ngưng hoạt động Gateway (P14): giữ dữ liệu; telemetry gửi sau đó bị bỏ."""
    gateway, _, _ = await _lock_gateway(session, gateway_id)
    if gateway.status == "retired":
        raise DeviceRuleError("GATEWAY_RETIRED", 409)
    old = gateway.status
    gateway.status, gateway.retired_at = "retired", now
    await session.flush()
    await _audit(session, who, "gateway.retire", gateway.id, {"status": {"old": old, "new": "retired"}},
                 entity_type="gateway")  # fmt: skip
    return gateway


# ---------- mạng LoRa ----------


async def list_networks(session: AsyncSession) -> list[LoraNetwork]:
    return await repository.networks(session)


async def create_network(session: AsyncSession, who: Who, code: str, name: str, note: str | None) -> LoraNetwork:
    """Thêm mạng LoRa (khu triển khai mới mà Gateway hai khu không nghe được node của nhau, P15)."""
    network = await repository.insert_network(session, code, name, note)
    if network is None:
        raise DeviceRuleError("NETWORK_CODE_TAKEN", 409, code=code)
    await _audit(session, who, "lora_network.create", network.id, {"code": code, "name": name},
                 entity_type="lora_network")  # fmt: skip
    return network


async def update_network(session: AsyncSession, who: Who, network_id: int, fields: dict) -> LoraNetwork:
    network = await repository.get_network(session, network_id)
    if network is None:
        raise DeviceRuleError("NETWORK_NOT_FOUND", 404)
    changes = _diff(network, fields)
    _apply(network, fields)
    await session.flush()
    if changes:
        await _audit(session, who, "lora_network.update", network.id, changes, entity_type="lora_network")
    return network


# ---------- tiện ích ----------


async def _lock_node(session: AsyncSession, node_id: int) -> tuple[Node, float | None, float | None]:
    row = await repository.node_with_position(session, node_id, for_update=True)
    if row is None:
        raise DeviceRuleError("NODE_NOT_FOUND", 404)
    return row.Node, row.lat, row.lng


async def _lock_gateway(session: AsyncSession, gateway_id: str) -> tuple[Gateway, float | None, float | None]:
    row = await repository.gateway_with_position(session, gateway_id, for_update=True)
    if row is None:
        raise DeviceRuleError("GATEWAY_NOT_FOUND", 404)
    return row.Gateway, row.lat, row.lng


def _point(lat: float | None, lng: float | None) -> WKTElement | None:
    return WKTElement(f"POINT({lng} {lat})", srid=4326) if lat is not None and lng is not None else None


def _apply(obj: object, fields: dict) -> None:
    for key, value in fields.items():
        setattr(obj, key, value)


def _diff(obj: object, fields: dict) -> dict:
    """{trường: {old, new}} cho các trường thật sự đổi (để ghi audit)."""
    return {k: {"old": getattr(obj, k), "new": v} for k, v in fields.items() if getattr(obj, k) != v}


def _check_interval(node: Node) -> None:
    """Khóa chu kỳ cần có chu kỳ kỳ vọng (CHECK của bảng nodes)."""
    if node.interval_locked and node.expected_interval_s is None:
        raise DeviceRuleError("INTERVAL_REQUIRED", 422)


async def _audit(
    session: AsyncSession, who: Who, action: str, entity_id: object, changes: dict, entity_type: str = "node"
) -> None:
    await audit.record(session, action, user_id=who.user_id, username=who.username, entity_type=entity_type,
                       entity_id=entity_id, changes=changes, ip=who.ip)  # fmt: skip
