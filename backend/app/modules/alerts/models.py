"""Model SQLAlchemy của module alerts (database_design 5.6)."""

from datetime import datetime

from sqlalchemy import BigInteger, Computed, FetchedValue, ForeignKey, Identity, Integer, SmallInteger, Text
from sqlalchemy.dialects.postgresql import DOUBLE_PRECISION, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

DB_DEFAULT = {"server_default": FetchedValue()}


class AlertRule(Base):
    """Quy tắc: ngưỡng nhiều mức (`levels`) cho `threshold`, hoặc một mức (`severity`) cho offline/pin/cảm biến."""

    __tablename__ = "alert_rules"

    id: Mapped[int] = mapped_column(Integer, Identity(always=True), primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    metric: Mapped[str | None] = mapped_column(Text)
    basis: Mapped[str | None] = mapped_column(Text)
    operator: Mapped[str | None] = mapped_column(Text)
    levels: Mapped[list] = mapped_column(JSONB, **DB_DEFAULT)
    severity: Mapped[str | None] = mapped_column(Text)
    max_horizon_h: Mapped[int | None] = mapped_column(SmallInteger)
    node_id: Mapped[int | None] = mapped_column(ForeignKey("nodes.id"))
    enabled: Mapped[bool] = mapped_column(**DB_DEFAULT)
    created_at: Mapped[datetime] = mapped_column(**DB_DEFAULT)
    updated_at: Mapped[datetime] = mapped_column(**DB_DEFAULT)


class Alert(Base):
    """Một sự cố của (quy tắc, đối tượng); mức có thể nâng/hạ, đóng tự động hoặc thủ công."""

    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    rule_id: Mapped[int | None] = mapped_column(ForeignKey("alert_rules.id"))
    kind: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(Text)
    peak_severity: Mapped[str] = mapped_column(Text)
    subject_type: Mapped[str] = mapped_column(Text)
    node_id: Mapped[int | None] = mapped_column(Integer)
    gateway_id: Mapped[str | None] = mapped_column(Text)
    subject_key: Mapped[str] = mapped_column(
        Text, Computed("subject_type || ':' || coalesce(node_id::text, gateway_id)")
    )
    metric: Mapped[str | None] = mapped_column(Text)
    first_value: Mapped[float | None] = mapped_column(DOUBLE_PRECISION)
    peak_value: Mapped[float | None] = mapped_column(DOUBLE_PRECISION)
    last_value: Mapped[float | None] = mapped_column(DOUBLE_PRECISION)
    status: Mapped[str] = mapped_column(Text, **DB_DEFAULT)
    message: Mapped[str] = mapped_column(Text)
    opened_at: Mapped[datetime]
    last_triggered_at: Mapped[datetime]
    trigger_count: Mapped[int] = mapped_column(**DB_DEFAULT)
    acknowledged_at: Mapped[datetime | None]
    acknowledged_by: Mapped[int | None] = mapped_column(BigInteger)
    resolved_at: Mapped[datetime | None]
    resolved_by: Mapped[int | None] = mapped_column(BigInteger)
    resolution: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)


class AlertState(Base):
    """Trạng thái hiện tại + mốc đã xử lý (R17) của (quy tắc, đối tượng); `level` NULL = bình thường."""

    __tablename__ = "alert_states"

    rule_id: Mapped[int] = mapped_column(ForeignKey("alert_rules.id"), primary_key=True)
    subject_key: Mapped[str] = mapped_column(Text, primary_key=True)
    level: Mapped[str | None] = mapped_column(Text)
    current_alert_id: Mapped[int | None] = mapped_column(BigInteger)
    watermark_at: Mapped[datetime]
    watermark_id: Mapped[int] = mapped_column(BigInteger, **DB_DEFAULT)
    updated_at: Mapped[datetime] = mapped_column(**DB_DEFAULT)


class AlertEvent(Base):
    """Lịch sử một lần đổi trạng thái (opened, escalated, …), kể cả sự cố phát hiện muộn (`late_exceedance`)."""

    __tablename__ = "alert_events"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    alert_id: Mapped[int | None] = mapped_column(BigInteger)
    rule_id: Mapped[int | None] = mapped_column(Integer)
    subject_key: Mapped[str] = mapped_column(Text)
    event: Mapped[str] = mapped_column(Text)
    severity: Mapped[str | None] = mapped_column(Text)
    value: Mapped[float | None] = mapped_column(DOUBLE_PRECISION)
    occurred_at: Mapped[datetime]
    recorded_at: Mapped[datetime] = mapped_column(**DB_DEFAULT)
    details: Mapped[dict | None] = mapped_column(JSONB)
