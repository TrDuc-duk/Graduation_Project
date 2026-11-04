"""Job `cleanup` (03:00 hằng ngày, backend_design 10): xóa dữ liệu vận hành đã hết hạn giữ.

Dữ liệu thô và log ingest do retention policy của TimescaleDB xóa, không nằm ở đây.
"""

from datetime import datetime, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import timeutil
from app.core.db import run_in_transaction

DAY = timedelta(days=1)

# (tên, câu lệnh, tuổi tối đa): mỗi câu lệnh xóa bản ghi cũ hơn :cutoff
RULES: list[tuple[str, str, timedelta]] = [
    ("outbox_events", "DELETE FROM outbox_events WHERE status = 'done' AND processed_at < :cutoff", 7 * DAY),
    ("job_runs", "DELETE FROM job_runs WHERE started_at < :cutoff", 30 * DAY),
    ("assistant_calls", "DELETE FROM assistant_calls WHERE called_at < :cutoff", 30 * DAY),
    ("security_events", "DELETE FROM security_events WHERE occurred_at < :cutoff", 90 * DAY),
    ("notifications", "DELETE FROM notifications WHERE created_at < :cutoff", 90 * DAY),
    ("auth_sessions",
     "DELETE FROM auth_sessions WHERE coalesce(revoked_at, expires_at) < :cutoff AND (revoked_at IS NOT NULL "
     "OR expires_at < now())", 30 * DAY),
    # Cảnh báo đã đóng kéo theo alert_events của nó (ON DELETE CASCADE); sự cố muộn đứng riêng xóa theo thời điểm
    ("alerts", "DELETE FROM alerts WHERE status = 'resolved' AND resolved_at < :cutoff", 365 * DAY),
    ("alert_events", "DELETE FROM alert_events WHERE alert_id IS NULL AND recorded_at < :cutoff", 365 * DAY),
    ("audit_logs", "DELETE FROM audit_logs WHERE occurred_at < :cutoff", 365 * DAY),
]  # fmt: skip


async def cleanup() -> dict:
    """Xóa theo từng bảng trong transaction riêng; trả số dòng đã xóa của mỗi bảng."""
    now = timeutil.now()
    deleted: dict[str, int] = {}
    for name, sql, max_age in RULES:
        deleted[name] = await run_in_transaction(lambda s, q=sql, c=now - max_age: _delete(s, q, c))
    return deleted


async def _delete(session: AsyncSession, sql: str, cutoff: datetime) -> int:
    r = await session.execute(text(sql), {"cutoff": cutoff})
    return r.rowcount or 0
