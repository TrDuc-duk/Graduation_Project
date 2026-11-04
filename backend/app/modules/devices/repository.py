"""Truy vấn SQL của module devices. Không commit; transaction do service/người gọi quản lý."""

from datetime import datetime

from sqlalchemy import Row, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.devices.models import Gateway, LoraNetwork, Node, NodeGatewayLink, NodeSensor

DEFAULT_NETWORK = "default"


async def lock_default_network(session: AsyncSession) -> LoraNetwork:
    """Khóa dòng mạng 'default' tới hết transaction: các lần cấp mã Gateway/địa chỉ node chạy lần lượt."""
    stmt = select(LoraNetwork).where(LoraNetwork.code == DEFAULT_NETWORK).with_for_update()
    return (await session.scalars(stmt)).one()


async def default_network_id(session: AsyncSession) -> int:
    """ID của mạng LoRa 'default' (mọi Gateway hiện thuộc mạng này)."""
    return (await session.scalars(select(LoraNetwork.id).where(LoraNetwork.code == DEFAULT_NETWORK))).one()


async def lock_or_create_network(session: AsyncSession, code: str, name: str) -> LoraNetwork:
    """Khóa (tạo nếu chưa có) mạng LoRa theo mã tới hết transaction."""
    await session.execute(insert(LoraNetwork).values(code=code, name=name).on_conflict_do_nothing())
    stmt = select(LoraNetwork).where(LoraNetwork.code == code).with_for_update()
    return (await session.scalars(stmt)).one()


async def lock_network(session: AsyncSession, network_id: int) -> None:
    """Khóa dòng một mạng LoRa tới hết transaction (dùng khi cấp địa chỉ node)."""
    await session.execute(select(LoraNetwork.id).where(LoraNetwork.id == network_id).with_for_update())


async def gateway_ids(session: AsyncSession) -> list[str]:
    """Mọi mã Gateway đang có (để sinh mã kế tiếp)."""
    return list((await session.scalars(select(Gateway.id))).all())


async def list_nodes(session: AsyncSession) -> list[Node]:
    """Mọi node chưa ngưng hoạt động, theo id."""
    return list((await session.scalars(select(Node).where(Node.status != "retired").order_by(Node.id))).all())


async def list_public_nodes(session: AsyncSession) -> list[Node]:
    """Trạm công khai: node đã duyệt (`active`) và bật `is_public`, theo mã trạm."""
    stmt = select(Node).where(Node.status == "active", Node.is_public.is_(True)).order_by(Node.station_code)
    return list((await session.scalars(stmt)).all())


async def node_positions(session: AsyncSession, node_ids: list[int]) -> dict[int, tuple[float, float]]:
    """Tọa độ (vĩ độ, kinh độ) của các node đã có vị trí; node chưa có tọa độ không nằm trong kết quả."""
    if not node_ids:
        return {}
    stmt = select(Node.id, func.ST_Y(Node.geom), func.ST_X(Node.geom)).where(
        Node.id.in_(node_ids), Node.geom.is_not(None)
    )
    return {node_id: (lat, lng) for node_id, lat, lng in (await session.execute(stmt)).all()}


async def forecast_nodes(session: AsyncSession) -> list[Node]:
    """Node được dự báo: đang `active` và bật `forecast_enabled` (backend_design 8.4), theo id."""
    stmt = select(Node).where(Node.status == "active", Node.forecast_enabled.is_(True)).order_by(Node.id)
    return list((await session.scalars(stmt)).all())


async def public_points(session: AsyncSession) -> list[Row]:
    """Trạm công khai có tọa độ (active, is_public, geom khác NULL): (Node, lat, lng, geometry GeoJSON)."""
    stmt = (
        select(
            Node,
            func.ST_Y(Node.geom).label("lat"),
            func.ST_X(Node.geom).label("lng"),
            func.ST_AsGeoJSON(Node.geom).label("geojson"),
        )
        .where(Node.status == "active", Node.is_public.is_(True), Node.geom.is_not(None))
        .order_by(Node.station_code)
    )
    return list((await session.execute(stmt)).all())


async def nearest_public(session: AsyncSession, lat: float, lng: float, limit: int) -> list[Row]:
    """Trạm công khai có tọa độ gần điểm (lat, lng) nhất: (Node, lat, lng, distance_m).

    Sắp xếp và khoảng cách cùng một công thức `ST_Distance` trên geography (mét), không dùng `<->` trên geometry 4326
    vì nó xếp theo độ (backend_design 3.2, R35).
    """
    point = func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326)
    distance = func.ST_Distance(func.Geography(Node.geom), func.Geography(point))
    stmt = (
        select(Node, func.ST_Y(Node.geom).label("lat"), func.ST_X(Node.geom).label("lng"), distance.label("distance_m"))
        .where(Node.status == "active", Node.is_public.is_(True), Node.geom.is_not(None))
        .order_by(distance, Node.station_code)
        .limit(limit)
    )
    return list((await session.execute(stmt)).all())


async def get_node(session: AsyncSession, node_id: int) -> Node | None:
    """Đọc một node theo id nội bộ."""
    return await session.get(Node, node_id)


async def get_gateway(session: AsyncSession, gateway_id: str, *, for_update: bool = False) -> Gateway | None:
    """Đọc một Gateway theo mã; for_update=True thì khóa dòng tới hết transaction."""
    stmt = select(Gateway).where(Gateway.id == gateway_id)
    if for_update:
        stmt = stmt.with_for_update()
    return (await session.scalars(stmt)).one_or_none()


async def insert_gateway_if_absent(
    session: AsyncSession, gateway_id: str, network_id: int, registered_via: str
) -> bool:
    """Tạo Gateway pending nếu chưa có (an toàn khi hai request cùng tạo); trả True nếu vừa tạo."""
    stmt = (
        insert(Gateway)
        .values(id=gateway_id, lora_network_id=network_id, name=gateway_id, registered_via=registered_via)
        .on_conflict_do_nothing(index_elements=["id"])
        .returning(Gateway.id)
    )
    return (await session.scalar(stmt)) is not None


async def all_gateways(session: AsyncSession) -> list[Gateway]:
    """Mọi Gateway, theo mã."""
    return list((await session.scalars(select(Gateway).order_by(Gateway.id))).all())


async def active_gateways(session: AsyncSession) -> list[Gateway]:
    """Gateway đang active, theo mã (danh sách cho cổng cấu hình của node)."""
    return list((await session.scalars(select(Gateway).where(Gateway.status == "active").order_by(Gateway.id))).all())


async def active_nodes(session: AsyncSession) -> list[Node]:
    """Node đang active, theo id (đánh giá trạng thái kết nối và cảnh báo thiết bị)."""
    return list((await session.scalars(select(Node).where(Node.status == "active").order_by(Node.id))).all())


async def set_connectivity(
    session: AsyncSession, table: str, key: object, old: str, new: str, cutoff: datetime | None
) -> bool:
    """Đổi `connectivity` của node/Gateway nếu trạng thái vẫn như lúc đọc và `last_seen_at` vẫn ứng với `new`
    (so với `cutoff`). Ingest vừa đặt online với số đo mới thì câu lệnh không khớp, không ghi đè.
    Trả True khi đã đổi."""
    cond = {
        "offline": "last_seen_at < :cutoff",
        "online": "last_seen_at >= :cutoff",
        "unknown": "last_seen_at IS NULL",
    }[new]
    r = await session.execute(
        text(f"UPDATE {table} SET connectivity = :new WHERE id = :id AND connectivity = :old AND {cond}"),
        {"new": new, "id": key, "old": old, "cutoff": cutoff},
    )
    return (r.rowcount or 0) > 0


async def live_nodes(session: AsyncSession, network_id: int, addrs: list[int]) -> dict[int, Node]:
    """Node chưa retired đang giữ các địa chỉ trong mạng: {địa chỉ: Node}."""
    stmt = select(Node).where(Node.lora_network_id == network_id, Node.lora_addr.in_(addrs), Node.status != "retired")
    return {n.lora_addr: n for n in (await session.scalars(stmt)).all()}


async def quarantined_addrs(session: AsyncSession, network_id: int, since: datetime) -> set[int]:
    """Địa chỉ của node retired sau `since` (còn trong thời gian cách ly, chưa được cấp lại)."""
    stmt = select(Node.lora_addr).where(
        Node.lora_network_id == network_id, Node.status == "retired", Node.retired_at >= since
    )
    return set((await session.scalars(stmt)).all())


async def live_addrs(session: AsyncSession, network_id: int) -> set[int]:
    """Địa chỉ đang thuộc node chưa retired trong mạng."""
    stmt = select(Node.lora_addr).where(Node.lora_network_id == network_id, Node.status != "retired")
    return set((await session.scalars(stmt)).all())


async def next_station_number(session: AsyncSession) -> int:
    """Lấy số kế tiếp của station_code_seq (không bao giờ lặp lại)."""
    return await session.scalar(text("SELECT nextval('station_code_seq')"))


async def min_effective_interval(session: AsyncSession, gateway_id: str, since: datetime) -> int | None:
    """c_min: chu kỳ hiệu lực nhỏ nhất của các node mà Gateway chuyển tiếp từ `since` (backend_design 6.6.3).

    Chu kỳ hiệu lực theo R24: khóa → expected; không khóa → observed, thiếu thì expected.
    """
    stmt = text("""
        SELECT min(CASE WHEN n.interval_locked THEN n.expected_interval_s
                        ELSE coalesce(n.observed_interval_s, n.expected_interval_s) END)
        FROM node_gateway_links l JOIN nodes n ON n.id = l.node_id
        WHERE l.gateway_id = :gw AND l.last_seen_at >= :since
    """)
    return await session.scalar(stmt, {"gw": gateway_id, "since": since})


async def upsert_link(session: AsyncSession, node_id: int, gateway_id: str, at: datetime, packets: int) -> None:
    """Ghi nhận Gateway vừa chuyển tiếp `packets` gói của node."""
    stmt = insert(NodeGatewayLink).values(
        node_id=node_id, gateway_id=gateway_id, first_seen_at=at, last_seen_at=at, packet_count=packets
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=["node_id", "gateway_id"],
        set_={
            "last_seen_at": func.greatest(NodeGatewayLink.last_seen_at, at),
            "packet_count": NodeGatewayLink.packet_count + packets,
        },
    )
    await session.execute(stmt)


async def get_sensor(session: AsyncSession, node_id: int, sensor: str) -> NodeSensor | None:
    """Đọc trạng thái một cảm biến của node."""
    return await session.get(NodeSensor, (node_id, sensor))


async def search_nodes(
    session: AsyncSession, status: str | None, connectivity: str | None, q: str | None, offset: int, limit: int
) -> tuple[list[Row], int]:
    """Node cho Admin (kể cả pending, retired), lọc trạng thái/kết nối, tìm theo tên, mã trạm, mã thiết bị.

    Trả (trang các dòng (Node, lat, lng), tổng số).
    """
    conds = []
    if status:
        conds.append(Node.status == status)
    if connectivity:
        conds.append(Node.connectivity == connectivity)
    if q:
        like = f"%{q.strip()}%"
        conds.append(Node.name.ilike(like) | Node.station_code.ilike(like) | Node.device_code.ilike(like))
    total = await session.scalar(select(func.count()).select_from(Node).where(*conds))
    stmt = (
        select(Node, func.ST_Y(Node.geom).label("lat"), func.ST_X(Node.geom).label("lng"))
        .where(*conds)
        .order_by(Node.id)
        .offset(offset)
        .limit(limit)
    )
    return list((await session.execute(stmt)).all()), int(total or 0)


async def node_with_position(session: AsyncSession, node_id: int, *, for_update: bool = False) -> Row | None:
    """(Node, lat, lng) theo id; khóa dòng khi sửa."""
    stmt = select(Node, func.ST_Y(Node.geom).label("lat"), func.ST_X(Node.geom).label("lng")).where(Node.id == node_id)
    if for_update:
        stmt = stmt.with_for_update(of=Node)
    return (await session.execute(stmt.execution_options(populate_existing=True))).first()


async def sensors_of(session: AsyncSession, node_id: int) -> list[NodeSensor]:
    """Trạng thái từng cảm biến của node."""
    stmt = select(NodeSensor).where(NodeSensor.node_id == node_id).order_by(NodeSensor.sensor)
    return list((await session.scalars(stmt)).all())


async def search_gateways(session: AsyncSession, status: str | None, offset: int, limit: int) -> tuple[list[Row], int]:
    """Gateway cho Admin, lọc trạng thái; trả (trang các dòng (Gateway, lat, lng), tổng số)."""
    conds = [Gateway.status == status] if status else []
    total = await session.scalar(select(func.count()).select_from(Gateway).where(*conds))
    stmt = (
        select(Gateway, func.ST_Y(Gateway.geom).label("lat"), func.ST_X(Gateway.geom).label("lng"))
        .where(*conds)
        .order_by(Gateway.id)
        .offset(offset)
        .limit(limit)
    )
    return list((await session.execute(stmt)).all()), int(total or 0)


async def gateway_with_position(session: AsyncSession, gateway_id: str, *, for_update: bool = False) -> Row | None:
    """(Gateway, lat, lng) theo mã; khóa dòng khi sửa."""
    stmt = select(Gateway, func.ST_Y(Gateway.geom).label("lat"), func.ST_X(Gateway.geom).label("lng")).where(
        Gateway.id == gateway_id
    )
    if for_update:
        stmt = stmt.with_for_update(of=Gateway)
    return (await session.execute(stmt.execution_options(populate_existing=True))).first()


async def networks(session: AsyncSession) -> list[LoraNetwork]:
    return list((await session.scalars(select(LoraNetwork).order_by(LoraNetwork.id))).all())


async def get_network(session: AsyncSession, network_id: int) -> LoraNetwork | None:
    return await session.get(LoraNetwork, network_id)


async def insert_network(session: AsyncSession, code: str, name: str, note: str | None) -> LoraNetwork | None:
    """Thêm mạng LoRa; mã đã có thì trả None (không làm hỏng transaction như lỗi UNIQUE)."""
    stmt = (
        insert(LoraNetwork).values(code=code, name=name, note=note).on_conflict_do_nothing().returning(LoraNetwork.id)
    )
    new_id = await session.scalar(stmt)
    return None if new_id is None else await session.get(LoraNetwork, new_id)


async def links_of_gateway(session: AsyncSession, gateway_id: str) -> list[Row]:
    """Các node Gateway từng chuyển tiếp: (NodeGatewayLink, Node)."""
    stmt = (
        select(NodeGatewayLink, Node)
        .join(Node, Node.id == NodeGatewayLink.node_id)
        .where(NodeGatewayLink.gateway_id == gateway_id)
        .order_by(NodeGatewayLink.last_seen_at.desc())
    )
    return list((await session.execute(stmt)).all())


async def links_of_node(session: AsyncSession, node_id: int) -> list[NodeGatewayLink]:
    """Các Gateway từng chuyển tiếp gói của node, mới nghe trước."""
    stmt = (
        select(NodeGatewayLink).where(NodeGatewayLink.node_id == node_id).order_by(NodeGatewayLink.last_seen_at.desc())
    )
    return list((await session.scalars(stmt)).all())


async def gateways_near(session: AsyncSession, node_id: int, radius_m: float) -> list[Row]:
    """Gateway có tọa độ trong bán kính `radius_m` quanh node (geography, PostGIS): (Gateway, distance_m)."""
    stmt = text(
        "SELECT g.id, g.name, g.status, ST_Distance(n.geom::geography, g.geom::geography) AS distance_m "
        "FROM nodes n JOIN gateways g ON g.geom IS NOT NULL "
        "WHERE n.id = :n AND n.geom IS NOT NULL AND ST_DWithin(n.geom::geography, g.geom::geography, :r) "
        "ORDER BY distance_m"
    )
    return list((await session.execute(stmt, {"n": node_id, "r": radius_m})).all())


BATTERY_LOW_PCT = 20  # pin yếu: < 20% và không cắm điện ngoài (backend_design 9, quy tắc battery_low)


async def status_counts(session: AsyncSession) -> dict:
    """Số node/Gateway theo trạng thái và kết nối, số trạm công khai có tọa độ, cảm biến lỗi, pin yếu."""
    row = (
        await session.execute(
            text(
                "SELECT "
                "(SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM nodes GROUP BY 1) a) "
                "  AS nodes, "
                "(SELECT jsonb_object_agg(connectivity, n) FROM (SELECT connectivity, count(*) n FROM nodes "
                "  WHERE status = 'active' GROUP BY 1) b) AS node_connectivity, "
                "(SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM gateways GROUP BY 1) c) "
                "  AS gateways, "
                "(SELECT jsonb_object_agg(connectivity, n) FROM (SELECT connectivity, count(*) n FROM gateways "
                "  WHERE status = 'active' GROUP BY 1) d) AS gateway_connectivity, "
                "(SELECT count(*) FROM nodes WHERE status = 'active' AND is_public AND geom IS NOT NULL) AS public, "
                "(SELECT count(DISTINCT s.node_id) FROM node_sensors s JOIN nodes n ON n.id = s.node_id "
                "  WHERE n.status = 'active' AND s.enabled AND s.health = 'error') AS sensor_error_nodes, "
                "(SELECT count(*) FROM nodes WHERE status = 'active' AND battery_pct < :low "
                "  AND power_source <> 'external') AS battery_low_nodes"
            ),
            {"low": BATTERY_LOW_PCT},
        )
    ).one()
    return {k: v or ({} if k in ("nodes", "node_connectivity", "gateways", "gateway_connectivity") else 0)
            for k, v in row._mapping.items()}  # fmt: skip
