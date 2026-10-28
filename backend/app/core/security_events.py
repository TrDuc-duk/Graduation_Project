"""Ghi sự kiện bảo mật (backend_design 14.3) để Admin xem ở trang Hệ thống."""

import json
from datetime import datetime
from typing import Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import run_in_transaction

Severity = Literal["info", "warning", "critical"]


async def record(
    session: AsyncSession,
    kind: str,
    severity: Severity,
    *,
    source_ip: str | None = None,
    gateway_id: str | None = None,
    node_id: int | None = None,
    occurred_at: datetime | None = None,
    **details: object,
) -> None:
    """Ghi một sự kiện trong transaction hiện tại. `details` là thông tin thêm, không chứa secret.

    `occurred_at` mặc định là giờ DB; truyền thời điểm của ứng dụng khi cần đếm theo cửa sổ (vd đăng nhập sai).
    """
    await session.execute(
        text(
            "INSERT INTO security_events (occurred_at, kind, severity, source_ip, gateway_id, node_id, details) "
            "VALUES (coalesce(:at, now()), :kind, :sev, CAST(:ip AS inet), :gw, :node, CAST(:details AS jsonb))"
        ),
        {
            "at": occurred_at,
            "kind": kind,
            "sev": severity,
            "ip": source_ip,
            "gw": gateway_id,
            "node": node_id,
            "details": json.dumps(details, default=str) if details else None,
        },
    )


async def record_now(kind: str, severity: Severity, **kwargs: object) -> None:
    """Ghi sự kiện trong một transaction riêng (khi request đang bị từ chối, không có transaction nào)."""
    await run_in_transaction(lambda s: record(s, kind, severity, **kwargs))


async def search(
    session: AsyncSession, kind: str | None, severity: str | None, start: datetime | None, end: datetime | None,
    offset: int, limit: int,
) -> tuple[list, int]:  # fmt: skip
    """Sự kiện bảo mật có lọc, mới → cũ (trang Hệ thống, 14.3)."""
    where, params = ["true"], {"o": offset, "n": limit}
    for col, value, op in (("kind", kind, "="), ("severity", severity, "="), ("occurred_at", start, ">"),
                           ("occurred_at", end, "<=")):  # fmt: skip
        if value is not None:
            key = f"p{len(params)}"
            where.append(f"{col} {op} :{key}")
            params[key] = value
    cond = " AND ".join(where)
    total = await session.scalar(text(f"SELECT count(*) FROM security_events WHERE {cond}"), params)
    rows = await session.execute(
        text(
            "SELECT id, occurred_at, kind, severity, source_ip, gateway_id, node_id, user_id, details "
            f"FROM security_events WHERE {cond} ORDER BY occurred_at DESC, id DESC OFFSET :o LIMIT :n"
        ),
        params,
    )
    return list(rows.all()), total or 0


async def count_since(session: AsyncSession, severity: str, since: datetime) -> int:
    """Số sự kiện mức `severity` từ `since` (việc cần làm ở Tổng quan)."""
    stmt = text("SELECT count(*) FROM security_events WHERE severity = :s AND occurred_at > :t")
    return await session.scalar(stmt, {"s": severity, "t": since}) or 0
