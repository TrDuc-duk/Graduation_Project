"""Job `device_status` (mỗi phút, backend_design 9.3, 10): kết nối node/Gateway, cảnh báo offline/pin/cảm biến."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import events, timeutil
from app.core.db import run_in_transaction
from app.modules.alerts import service
from app.modules.devices import service as devices
from app.modules.devices.service import ConnectivityChange


async def device_status() -> dict:
    """Cập nhật `connectivity` (phát `device_status`, và `station_status` cho trạm công khai), rồi đánh giá cảnh báo
    thiết bị cho từng node/Gateway active trong transaction ngắn riêng; đóng cảnh báo của thiết bị không còn active."""
    now = timeutil.now()
    changes = await run_in_transaction(lambda s: _connectivity(s, now))
    node_ids = await run_in_transaction(lambda s: _ids(s))
    for node_id in node_ids["nodes"]:
        await run_in_transaction(lambda s, n=node_id: service.evaluate_node(s, n, now))
    for gateway_id in node_ids["gateways"]:
        await run_in_transaction(lambda s, g=gateway_id: service.evaluate_gateway(s, g, now))
    closed = await run_in_transaction(lambda s: service.resolve_inactive(s, now))
    return {"changes": len(changes), "nodes": len(node_ids["nodes"]), "gateways": len(node_ids["gateways"]),
            "closed_inactive": closed}  # fmt: skip


async def _connectivity(session: AsyncSession, now) -> list[ConnectivityChange]:
    """Đổi trạng thái kết nối và phát sự kiện realtime trong cùng transaction (chỉ tới client sau commit)."""
    changes = await devices.update_connectivity(session, now)
    for c in changes:
        data = {"connectivity": c.new, "previous": c.old}
        if c.subject_type == "gateway":
            await events.notify(session, "device_status", data, gateway_id=c.subject_id)
            continue
        node = await devices.get_node(session, c.subject_id)
        await events.notify(session, "device_status", data, node_id=c.subject_id)
        if node is not None and c.new in ("online", "offline"):  # kênh công khai tự lọc trạm không công khai
            await events.notify(session, "station_status", {"online": c.new == "online"}, node_id=node.id,
                                station_code=node.station_code)  # fmt: skip
    return changes


async def _ids(session: AsyncSession) -> dict:
    """Id các node và Gateway đang active."""
    nodes = [n.id for n in await devices.active_nodes(session)]
    gateways = [g.id for g in await devices.list_active_gateways(session)]
    return {"nodes": nodes, "gateways": gateways}
