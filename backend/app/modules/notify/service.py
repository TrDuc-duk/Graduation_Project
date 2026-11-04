"""Hàng đợi tin Telegram (backend_design 9.4, R28): gửi **ít nhất một lần**, không bảo đảm đúng một lần.

- `enqueue` tạo dòng `notifications` trong cùng transaction với sự kiện cảnh báo (nội dung do `alerts` dựng sẵn).
- `send_pending` (job `notify_retry`) gửi sau khi commit: đặt `sending` trong transaction riêng rồi mới gọi API;
  tin còn `sending` quá lâu (tiến trình chết giữa chừng) được gửi lại với tiền tố "[Gửi lại]".
- Lỗi mạng/5xx/429 thử lại sau 30 giây, 2 phút, 10 phút rồi `failed`; lỗi gửi không ảnh hưởng vòng đời cảnh báo.
- Tối đa 20 tin/phút; vượt thì các tin còn lại gộp thành một tin tóm tắt.
"""

import logging
from datetime import datetime, timedelta

import httpx
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import settings_store, timeutil
from app.core.config import get_settings
from app.core.db import run_in_transaction
from app.modules.notify.models import Notification
from app.modules.notify.telegram import TelegramClient, TelegramError

log = logging.getLogger(__name__)

CHANNEL = "telegram"
SEVERITY_RANK = {"info": 0, "warning": 1, "critical": 2}
RETRY_DELAYS = (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=10))  # sau lần thử 1, 2, 3
PER_MINUTE = 20  # giới hạn của Telegram cho một nhóm
STALE_SENDING = timedelta(seconds=60)  # `sending` lâu hơn thời gian chờ HTTP nhiều lần = tiến trình đã chết giữa chừng
RESEND_PREFIX = "[Gửi lại] "
BATCH = 200

_client: TelegramClient | None = None
_transport: httpx.AsyncBaseTransport | None = None  # chỉ đặt trong test


async def channel_enabled() -> bool:
    """Kênh bật khi có token + chat id trong `.env` và Admin không tắt (`telegram_enabled`)."""
    s = get_settings()
    return bool(s.telegram_bot_token and s.telegram_chat_id) and bool(await settings_store.get("telegram_enabled"))


async def enqueue(
    session: AsyncSession, alert_event_id: int, message: str, severity: str, *, simulated: bool = False
) -> str:
    """Tạo tin cho một sự kiện cảnh báo (cùng transaction). Trả trạng thái: `pending`, hoặc `skipped` khi kênh tắt,
    mức dưới `telegram_min_severity`, hay trạm mô phỏng (P10). Chạy lại cùng sự kiện không tạo tin thứ hai."""
    reason = None
    if simulated:
        reason = "Trạm mô phỏng không gửi Telegram"
    elif not await channel_enabled():
        reason = "Kênh Telegram tắt"
    elif SEVERITY_RANK.get(severity, 0) < SEVERITY_RANK[await settings_store.get("telegram_min_severity")]:
        reason = "Dưới mức gửi tối thiểu"
    status = "skipped" if reason else "pending"
    await session.execute(
        text(
            "INSERT INTO notifications (alert_event_id, channel, status, message, last_error, next_try_at, created_at) "
            "VALUES (:e, :c, :st, :m, :r, :now, :now) ON CONFLICT (alert_event_id, channel) DO NOTHING"
        ),
        {"e": alert_event_id, "c": CHANNEL, "st": status, "m": message, "r": reason, "now": timeutil.now()},
    )
    return status


async def send_pending(now: datetime) -> dict:
    """Một lượt gửi: đưa tin `sending` bị bỏ dở về hàng chờ (kèm "[Gửi lại]"), rồi gửi các tin tới hạn trong giới hạn
    20 tin/phút; phần vượt gộp một tin tóm tắt. Kênh tắt thì các tin đang chờ thành `skipped`."""
    if not await channel_enabled():
        skipped = await run_in_transaction(lambda s: _skip_all_pending(s))
        return {"sent": 0, "skipped": skipped}
    await run_in_transaction(lambda s: _requeue_stale(s, now))
    sent_last_minute, due = await run_in_transaction(lambda s: _due(s, now))
    budget = PER_MINUTE - sent_last_minute
    if budget <= 0 or not due:
        return {"sent": 0, "due": len(due)}
    singles, merged = (due, []) if len(due) <= budget else (due[: budget - 1], due[budget - 1 :])
    sent = 0
    for row_id in singles:
        sent += await _send_group([row_id], False, now)
    if merged:
        sent += await _send_group(merged, True, now)
    return {"sent": sent, "merged": len(merged)}


async def send_test(message: str) -> None:
    """Gửi một tin thử ngay (không qua hàng chờ). Kênh tắt → TelegramError không thử lại."""
    s = get_settings()
    if not await channel_enabled():
        raise TelegramError("Kênh Telegram tắt (thiếu TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID hoặc đã tắt trong cấu hình)",
                            retryable=False)  # fmt: skip
    await _get_client().send(s.telegram_bot_token, s.telegram_chat_id, message)


async def for_events(session: AsyncSession, event_ids: list[int]) -> list[Notification]:
    """Trạng thái gửi tin của các sự kiện cảnh báo (chi tiết cảnh báo trên Admin)."""
    if not event_ids:
        return []
    stmt = select(Notification).where(Notification.alert_event_id.in_(event_ids)).order_by(Notification.id)
    return list((await session.scalars(stmt)).all())


async def counts(session: AsyncSession) -> dict[str, int]:
    """Số tin theo trạng thái (trang Hệ thống)."""
    rows = (await session.execute(text("SELECT status, count(*) AS n FROM notifications GROUP BY status"))).all()
    return {r.status: r.n for r in rows}


async def use_transport(transport: httpx.AsyncBaseTransport | None) -> None:
    """Chỉ dùng trong test: gọi Telegram qua transport giả."""
    global _transport
    _transport = transport
    await close()


async def close() -> None:
    """Đóng client HTTP (gọi khi tắt ứng dụng)."""
    global _client
    if _client is not None:
        await _client.close()
    _client = None


def _get_client() -> TelegramClient:
    """Client dùng chung trong tiến trình (tạo khi cần)."""
    global _client
    if _client is None:
        _client = TelegramClient(_transport)
    return _client


async def _skip_all_pending(session: AsyncSession) -> int:
    """Kênh tắt: tin đang chờ không bao giờ gửi được nữa → `skipped`."""
    r = await session.execute(
        text("UPDATE notifications SET status = 'skipped', last_error = 'Kênh Telegram tắt' WHERE status = 'pending'")
    )
    return r.rowcount or 0


async def _requeue_stale(session: AsyncSession, now: datetime) -> None:
    """Tin kẹt ở `sending` (tiến trình chết sau khi gọi API) → về hàng chờ, gửi lại với tiền tố "[Gửi lại]"."""
    await session.execute(
        text(
            "UPDATE notifications SET status = 'pending', next_try_at = :now, "
            "message = CASE WHEN message LIKE :p THEN message ELSE :prefix || message END "
            "WHERE status = 'sending' AND sending_at < :stale"
        ),
        {"now": now, "stale": now - STALE_SENDING, "prefix": RESEND_PREFIX, "p": RESEND_PREFIX + "%"},
    )


async def _due(session: AsyncSession, now: datetime) -> tuple[int, list[int]]:
    """(số tin đã gửi trong 60 giây qua, id các tin tới hạn theo thứ tự tạo)."""
    sent = await session.scalar(
        text("SELECT count(*) FROM notifications WHERE status = 'sent' AND sent_at > :since"),
        {"since": now - timedelta(minutes=1)},
    )
    due = await session.scalars(
        text("SELECT id FROM notifications WHERE status = 'pending' AND next_try_at <= :now ORDER BY id LIMIT :n"),
        {"now": now, "n": BATCH},
    )
    return int(sent or 0), list(due)


async def _send_group(ids: list[int], merge: bool, now: datetime) -> int:
    """Gửi một tin (một id) hoặc một tin tóm tắt cho nhiều id. Trả số tin đã gửi thành công."""

    async def claim(session: AsyncSession) -> list:
        return (
            await session.execute(
                text(
                    "UPDATE notifications SET status = 'sending', sending_at = :now, attempts = attempts + 1 "
                    "WHERE id = ANY(:ids) AND status = 'pending' RETURNING id, message, attempts"
                ),
                {"now": now, "ids": ids},
            )
        ).all()

    claimed = await run_in_transaction(claim)  # commit trước khi gọi API: chết giữa chừng thì còn dấu `sending`
    if not claimed:
        return 0
    s = get_settings()
    body = _summary_text([r.message for r in claimed]) if merge else claimed[0].message
    try:
        await _get_client().send(s.telegram_bot_token, s.telegram_chat_id, body)
    except TelegramError as exc:
        error = exc  # biến của except bị xóa khi ra khỏi khối; giữ lại cho lambda
        await run_in_transaction(lambda session: _after_failure(session, claimed, error, now))
        return 0
    note = "Gộp trong tin tóm tắt" if merge else None
    await run_in_transaction(
        lambda session: session.execute(
            text("UPDATE notifications SET status = 'sent', sent_at = :now, last_error = :note WHERE id = ANY(:ids)"),
            {"now": now, "note": note, "ids": [r.id for r in claimed]},
        )
    )
    return len(claimed)


async def _after_failure(session: AsyncSession, claimed: list, exc: TelegramError, now: datetime) -> None:
    """Lỗi gửi: còn lượt và lỗi tạm thời → hẹn lần sau (30 giây, 2 phút, 10 phút); không thì `failed`."""
    for r in claimed:
        if exc.retryable and r.attempts <= len(RETRY_DELAYS):
            await session.execute(
                text("UPDATE notifications SET status = 'pending', next_try_at = :t, last_error = :e WHERE id = :id"),
                {"t": now + RETRY_DELAYS[r.attempts - 1], "e": str(exc), "id": r.id},
            )
        else:
            await session.execute(
                text("UPDATE notifications SET status = 'failed', last_error = :e WHERE id = :id"),
                {"e": str(exc), "id": r.id},
            )


def _summary_text(messages: list[str]) -> str:
    """Tin tóm tắt khi vượt 20 tin/phút: số sự kiện, dòng đầu của tối đa 10 tin, liên kết trang cảnh báo."""
    lines = [f"Còn {len(messages)} sự kiện cảnh báo khác trong phút này (vượt giới hạn {PER_MINUTE} tin/phút):"]
    lines += [f"- {m.splitlines()[0]}" for m in messages[:10]]
    if len(messages) > 10:
        lines.append(f"- … và {len(messages) - 10} sự kiện khác")
    base = get_settings().public_base_url.rstrip("/")
    if base:
        lines.append(f"Chi tiết: {base}/admin/alerts")
    return "\n".join(lines)
