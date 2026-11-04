"""Job `notify_retry` (mỗi phút, backend_design 10): gửi tin Telegram tới hạn, gửi lại tin bị bỏ dở."""

from app.core import timeutil
from app.modules.notify import service


async def notify_retry() -> dict:
    """Một lượt gửi các `notifications` đang chờ."""
    return await service.send_pending(timeutil.now())
