"""Model SQLAlchemy của module notify (database_design 5.6)."""

from datetime import datetime

from sqlalchemy import BigInteger, FetchedValue, Identity, SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class Notification(Base):
    """Một tin của một sự kiện cảnh báo trên một kênh: pending → sending → sent | failed; hoặc skipped."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    alert_event_id: Mapped[int] = mapped_column(BigInteger)
    channel: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=FetchedValue())
    attempts: Mapped[int] = mapped_column(SmallInteger, server_default=FetchedValue())
    next_try_at: Mapped[datetime] = mapped_column(server_default=FetchedValue())
    sending_at: Mapped[datetime | None]
    last_error: Mapped[str | None] = mapped_column(Text)
    message: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=FetchedValue())
    sent_at: Mapped[datetime | None]
