"""Truy vấn SQL của module alerts. Không commit; transaction do service/người gọi quản lý."""

from datetime import UTC, datetime

from sqlalchemy import func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.alerts.models import Alert, AlertEvent, AlertRule, AlertState

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)  # mốc ban đầu: mọi dữ liệu đều mới hơn


async def rules(session: AsyncSession, kinds: tuple[str, ...], basis: str | None = None) -> list[AlertRule]:
    """Quy tắc đang bật theo loại (và `basis` cho quy tắc ngưỡng), theo id."""
    stmt = select(AlertRule).where(AlertRule.enabled, AlertRule.kind.in_(kinds))
    if basis is not None:
        stmt = stmt.where(AlertRule.basis == basis)
    return list((await session.scalars(stmt.order_by(AlertRule.id))).all())


async def lock_state(session: AsyncSession, rule_id: int, subject_key: str) -> AlertState:
    """Trạng thái của (quy tắc, đối tượng), tạo nếu chưa có, khóa FOR UPDATE: mọi lần đổi trạng thái đi tuần tự."""
    await session.execute(
        insert(AlertState)
        .values(rule_id=rule_id, subject_key=subject_key, watermark_at=EPOCH)
        .on_conflict_do_nothing(index_elements=["rule_id", "subject_key"])
    )
    stmt = (
        select(AlertState)
        .where(AlertState.rule_id == rule_id, AlertState.subject_key == subject_key)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return (await session.scalars(stmt)).one()


async def overlapping_alert(session: AsyncSession, rule_id: int, subject_key: str, at: datetime) -> int | None:
    """Cảnh báo của (quy tắc, đối tượng) có khoảng [opened_at, resolved_at] chứa thời điểm `at` (gắn sự cố muộn)."""
    stmt = (
        select(Alert.id)
        .where(
            Alert.rule_id == rule_id,
            Alert.subject_key == subject_key,
            Alert.opened_at <= at,
            or_(Alert.resolved_at.is_(None), Alert.resolved_at >= at),
        )
        .order_by(Alert.opened_at.desc())
        .limit(1)
    )
    return await session.scalar(stmt)


async def open_alerts_of_inactive_subjects(session: AsyncSession) -> list[Alert]:
    """Cảnh báo chưa đóng của node/Gateway không còn active (cảnh báo chỉ áp dụng cho thiết bị active, 9.1)."""
    stmt = text(
        """
        SELECT a.id FROM alerts a
        LEFT JOIN nodes n ON n.id = a.node_id
        LEFT JOIN gateways g ON g.id = a.gateway_id
        WHERE a.status <> 'resolved'
          AND coalesce(n.status, g.status) IS DISTINCT FROM 'active'
        """
    )
    ids = list((await session.scalars(stmt)).all())
    if not ids:
        return []
    return list((await session.scalars(select(Alert).where(Alert.id.in_(ids)).with_for_update())).all())


async def open_alerts_of_rule(session: AsyncSession, rule_id: int) -> list[Alert]:
    """Cảnh báo chưa đóng của một quy tắc (khi tắt/xóa quy tắc)."""
    stmt = select(Alert).where(Alert.rule_id == rule_id, Alert.status != "resolved").with_for_update()
    return list((await session.scalars(stmt)).all())


async def clear_state(session: AsyncSession, rule_id: int, subject_key: str, alert_id: int) -> None:
    """Đóng tay: trạng thái về bình thường nếu đang trỏ tới cảnh báo vừa đóng (lần vượt sau mở cảnh báo mới)."""
    await session.execute(
        update(AlertState)
        .where(AlertState.rule_id == rule_id, AlertState.subject_key == subject_key,
               AlertState.current_alert_id == alert_id)
        .values(level=None, current_alert_id=None, updated_at=func.now())
    )  # fmt: skip


async def get_alert(session: AsyncSession, alert_id: int, *, for_update: bool = False) -> Alert | None:
    """Cảnh báo theo id."""
    stmt = select(Alert).where(Alert.id == alert_id)
    if for_update:
        stmt = stmt.with_for_update()
    return (await session.scalars(stmt.execution_options(populate_existing=True))).first()


async def search_alerts(session: AsyncSession, filters: dict, offset: int, limit: int) -> tuple[list, int]:
    """Danh sách cảnh báo (mới nhất trước) kèm tên đối tượng; lọc theo trạng thái, mức, loại, node, thời gian."""
    where = ["TRUE"]
    params: dict = {"offset": offset, "limit": limit}
    if filters.get("status") == "active":
        where.append("a.status <> 'resolved'")
    elif filters.get("status"):
        where.append("a.status = :status")
        params["status"] = filters["status"]
    for key in ("severity", "kind", "node_id", "gateway_id"):
        if filters.get(key) is not None:
            where.append(f"a.{key} = :{key}")
            params[key] = filters[key]
    if filters.get("from") is not None:
        where.append("a.opened_at > :from_")
        params["from_"] = filters["from"]
    if filters.get("to") is not None:
        where.append("a.opened_at <= :to")
        params["to"] = filters["to"]
    cond = " AND ".join(where)
    rows = (
        await session.execute(
            text(
                f"""
                SELECT a.*, r.name AS rule_name, n.station_code, n.name AS node_name, g.name AS gateway_name
                FROM alerts a
                LEFT JOIN alert_rules r ON r.id = a.rule_id
                LEFT JOIN nodes n ON n.id = a.node_id
                LEFT JOIN gateways g ON g.id = a.gateway_id
                WHERE {cond}
                ORDER BY (a.status = 'resolved'), a.opened_at DESC, a.id DESC
                OFFSET :offset LIMIT :limit
                """
            ),
            params,
        )
    ).all()
    total = await session.scalar(text(f"SELECT count(*) FROM alerts a WHERE {cond}"), params)
    return rows, int(total or 0)


async def events_of(session: AsyncSession, alert_id: int) -> list[AlertEvent]:
    """Lịch sử của một cảnh báo, theo thứ tự ghi."""
    stmt = select(AlertEvent).where(AlertEvent.alert_id == alert_id).order_by(AlertEvent.id)
    return list((await session.scalars(stmt)).all())


async def late_events_of(session: AsyncSession, subject_key: str, start: datetime, end: datetime) -> list[AlertEvent]:
    """Sự cố muộn không gắn cảnh báo nào của đối tượng trong khoảng thời gian (xem cùng chi tiết cảnh báo)."""
    stmt = (
        select(AlertEvent)
        .where(AlertEvent.subject_key == subject_key, AlertEvent.alert_id.is_(None),
               AlertEvent.occurred_at > start, AlertEvent.occurred_at <= end)
        .order_by(AlertEvent.occurred_at)
    )  # fmt: skip
    return list((await session.scalars(stmt)).all())


async def open_counts(session: AsyncSession) -> dict[str, int]:
    """Số cảnh báo chưa đóng theo mức (tổng quan Admin)."""
    rows = (
        await session.execute(
            text("SELECT severity, count(*) AS n FROM alerts WHERE status <> 'resolved' GROUP BY severity")
        )
    ).all()
    return {r.severity: r.n for r in rows}


async def all_rules(session: AsyncSession) -> list[AlertRule]:
    """Mọi quy tắc (cả đang tắt), theo id."""
    return list((await session.scalars(select(AlertRule).order_by(AlertRule.id))).all())


async def get_rule(session: AsyncSession, rule_id: int, *, for_update: bool = False) -> AlertRule | None:
    """Quy tắc theo id."""
    stmt = select(AlertRule).where(AlertRule.id == rule_id)
    if for_update:
        stmt = stmt.with_for_update()
    return (await session.scalars(stmt.execution_options(populate_existing=True))).first()


async def rule_count(session: AsyncSession) -> int:
    """Số quy tắc hiện có."""
    return int(await session.scalar(select(func.count()).select_from(AlertRule)) or 0)
