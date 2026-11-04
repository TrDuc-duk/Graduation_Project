"""Hàng đợi tin Telegram (backend_design 9.4, R28) trên server Telegram giả (httpx.MockTransport)."""

from datetime import timedelta

import httpx
import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import run_in_transaction
from app.modules.notify import service as notify
from tests.conftest import T0
from tests.integration.helpers import execute, rows, scalar


class FakeTelegram:
    """Server giả: trả lần lượt các mã trong `codes` (hết thì 200), ghi lại nội dung đã nhận."""

    def __init__(self):
        self.codes: list[int] = []
        self.texts: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        import json

        self.texts.append(json.loads(request.content)["text"])
        code = self.codes.pop(0) if self.codes else 200
        return httpx.Response(code, json={"ok": code == 200, "description": "lỗi giả"})


@pytest.fixture
async def telegram(db, clock, monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:fake")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "-100")
    get_settings.cache_clear()
    fake = FakeTelegram()
    await notify.use_transport(httpx.MockTransport(fake))
    yield fake
    await notify.use_transport(None)
    get_settings.cache_clear()


def event(db) -> int:
    """Một sự kiện cảnh báo tối thiểu (FK của notifications)."""
    with db.begin() as conn:
        return conn.scalar(
            text(
                "INSERT INTO alert_events (subject_key, event, occurred_at) "
                "VALUES ('node:1', 'opened', now()) RETURNING id"
            )
        )


async def enqueue(db, severity: str = "warning", simulated: bool = False, message: str = "Tin") -> str:
    ev = event(db)
    return await run_in_transaction(lambda s: notify.enqueue(s, ev, message, severity, simulated=simulated))


def statuses(db) -> list[tuple]:
    return [(r.status, r.attempts) for r in rows(db, "SELECT status, attempts FROM notifications ORDER BY id")]


async def test_sent_once(db, clock, telegram):
    assert await enqueue(db, message="Mở cảnh báo") == "pending"
    assert await notify.send_pending(T0) == {"sent": 1, "merged": 0}
    assert telegram.texts == ["Mở cảnh báo"] and statuses(db) == [("sent", 1)]
    assert await notify.send_pending(T0 + timedelta(minutes=1)) == {"sent": 0, "due": 0}  # không gửi lại


async def test_retry_30s_2m_10m_then_failed(db, clock, telegram):
    telegram.codes = [500, 429, 502, 503]
    await enqueue(db)
    t = T0
    for delay in (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=10)):
        await notify.send_pending(t)
        [r] = rows(db, "SELECT status, next_try_at FROM notifications")
        assert (r.status, r.next_try_at) == ("pending", t + delay)
        assert await notify.send_pending(t + delay - timedelta(seconds=1)) == {"sent": 0, "due": 0}  # chưa tới hạn
        t += delay
    await notify.send_pending(t)
    assert statuses(db) == [("failed", 4)] and len(telegram.texts) == 4
    assert scalar(db, "SELECT last_error FROM notifications").startswith("HTTP 503")


async def test_client_error_fails_without_retry(db, clock, telegram):
    telegram.codes = [400]
    await enqueue(db)
    await notify.send_pending(T0)
    assert statuses(db) == [("failed", 1)]


async def test_stuck_sending_is_resent_with_prefix(db, clock, telegram):
    """Tiến trình chết sau khi gọi API, trước khi ghi `sent`: lần sau gửi lại kèm "[Gửi lại]" (ít nhất một lần)."""
    await enqueue(db, message="Mở cảnh báo")
    execute(db, "UPDATE notifications SET status = 'sending', sending_at = :t, attempts = 1", t=T0)
    assert await notify.send_pending(T0 + timedelta(seconds=30)) == {"sent": 0, "due": 0}  # có thể còn đang gửi
    await notify.send_pending(T0 + timedelta(minutes=2))
    assert telegram.texts == ["[Gửi lại] Mở cảnh báo"] and statuses(db) == [("sent", 2)]


async def test_over_20_per_minute_merged_into_summary(db, clock, telegram):
    for i in range(23):
        await enqueue(db, message=f"Tin {i}\nchi tiết")
    assert await notify.send_pending(T0) == {"sent": 23, "merged": 4}
    assert len(telegram.texts) == 20  # 19 tin riêng + 1 tin tóm tắt
    summary = telegram.texts[-1]
    assert summary.startswith("Còn 4 sự kiện cảnh báo khác") and "- Tin 19" in summary and "chi tiết" not in summary
    assert scalar(db, "SELECT count(*) FROM notifications WHERE status = 'sent'") == 23
    await enqueue(db)
    assert await notify.send_pending(T0 + timedelta(seconds=30)) == {"sent": 0, "due": 1}  # hết lượt trong phút này


async def test_skipped_cases(db, clock, telegram):
    assert await enqueue(db, severity="info") == "skipped"  # dưới telegram_min_severity (warning)
    assert await enqueue(db, simulated=True) == "skipped"  # trạm mô phỏng (P10)
    execute(db, "INSERT INTO app_settings (key, value) VALUES ('telegram_enabled', 'false')")
    from app.core import settings_store

    settings_store.clear_cache()
    assert await enqueue(db) == "skipped"
    reasons = [r.last_error for r in rows(db, "SELECT last_error FROM notifications ORDER BY id")]
    assert reasons == ["Dưới mức gửi tối thiểu", "Trạm mô phỏng không gửi Telegram", "Kênh Telegram tắt"]
    assert telegram.texts == []


async def test_disabled_channel_skips_waiting_messages(db, clock, monkeypatch):
    """Không có token: tin đang chờ (tạo khi còn bật) chuyển `skipped`, không gọi mạng."""
    ev = event(db)
    execute(db, "INSERT INTO notifications (alert_event_id, channel, message) VALUES (:e, 'telegram', 'x')", e=ev)
    assert await notify.send_pending(T0) == {"sent": 0, "skipped": 1}
    assert statuses(db) == [("skipped", 0)]
