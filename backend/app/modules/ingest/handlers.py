"""Handler outbox của module ingest (backend_design 6.9)."""

from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import outbox, timeutil
from app.modules.devices import service as devices
from app.modules.hourly import service as hourly
from app.modules.ingest import dedup
from app.modules.telemetry import service as telemetry
from app.modules.telemetry.qc import is_state_trusted


async def on_gateway_approved(session: AsyncSession, payload: dict) -> None:
    """`gateway_approved {gateway_id, approved_at}` (A3): bỏ cờ cách ly dữ liệu đã nhận, đối soát bản trùng theo thứ
    hạng của ingest (6.5), xếp hàng tính lại các giờ đã đóng, nâng trạng thái node theo bản ghi mới hơn (R18).

    Idempotent: chạy lại không còn bản nào mang cờ cách ly nên không đổi gì thêm.
    """
    now = timeutil.now()
    trusted = await telemetry.trust_gateway_data(
        session, payload["gateway_id"], datetime.fromisoformat(payload["approved_at"])
    )
    by_node: dict[int, list] = defaultdict(list)
    for r in trusted:
        by_node[r.node_id].append(r)
    for node_id, rows in by_node.items():
        node = await devices.get_node(session, node_id)
        superseded = await _reconcile(session, node_id, rows, devices.effective_interval(node) if node else None)
        alive = [r for r in rows if (r.id, r.measured_at) not in superseded]
        times = [r.measured_at for r in rows] + [measured_at for _, measured_at in superseded]
        await hourly.enqueue_closed_hours(session, node_id, times, now)
        if node is not None and alive:
            devices.apply_node_observation(node, _observation(payload["gateway_id"], alive))


def _observation(gateway_id: str, rows: list) -> devices.NodeObservation:
    """Trạng thái node từ các bản vừa được tin cậy, theo quy tắc của ingest (6.4.1): nghe thấy = lúc nhận mới nhất;
    lần thấy, pin, msg_id = bản đáng tin mới nhất (bỏ bản TIME_UNRELIABLE)."""
    obs = devices.NodeObservation(gateway_id=gateway_id, heard_at=max(r.received_at for r in rows))
    newest = max((r for r in rows if is_state_trusted(r.qc_flags)), key=lambda r: (r.measured_at, r.id), default=None)
    if newest is not None:
        obs.seen_at = obs.measurement_at = newest.measured_at
        obs.battery_pct, obs.msg_id = newest.battery_pct, newest.msg_id
    return obs


async def _reconcile(session: AsyncSession, node_id: int, rows: list, interval: int | None) -> set:
    """Bản vừa được tin cậy trùng nội dung với bản khác cùng node trong cửa sổ W: giữ bản hạng cao nhất (bằng hạng thì
    bản nhận trước), các bản còn lại đánh dấu SUPERSEDED. Trả khóa (id, measured_at) của các bản bị thay."""
    window = max(dedup.window_s(r.msg_id is not None, interval) for r in rows)
    since = min(r.received_at for r in rows) - timedelta(seconds=window)
    copies = await telemetry.find_matching_copies(session, node_id, list({r.payload_hash for r in rows}), since)
    groups: dict[int, list] = defaultdict(list)
    for c in copies:
        groups[c.payload_hash].append(c)
    losers: set = set()
    for row in rows:
        w = timedelta(seconds=dedup.window_s(row.msg_id is not None, interval))
        group = [c for c in groups[row.payload_hash] if abs(c.received_at - row.received_at) <= w]
        if len(group) < 2:
            continue
        best = min(group, key=lambda c: (tuple(not x for x in dedup.rank(c.qc_flags)), c.received_at, c.id))
        losers |= {(c.id, c.measured_at) for c in group if c.id != best.id}
    if losers:
        await telemetry.mark_superseded(session, sorted(losers), timeutil.now())
    return losers


def register() -> None:
    """Đăng ký handler (khi khởi tạo ứng dụng, trước khi dispatcher chạy)."""
    outbox.register_handler("gateway_approved", on_gateway_approved)
