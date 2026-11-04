"""Gọi Telegram Bot API `sendMessage`. Token chỉ nằm ở backend (`.env`), không ghi log (URL chứa token)."""

import logging

import httpx

log = logging.getLogger(__name__)
# httpx ghi cả URL (có token) ở mức INFO: chỉ để lại cảnh báo/lỗi để token không bao giờ vào log
logging.getLogger("httpx").setLevel(logging.WARNING)

API_URL = "https://api.telegram.org/bot{token}/sendMessage"
TIMEOUT_S = 10.0
MAX_TEXT = 4096  # giới hạn độ dài tin của Telegram


class TelegramError(Exception):
    """Gửi không thành công. `retryable` = lỗi mạng, 5xx hoặc 429 (thử lại được); lỗi khác (vd 400 sai chat)
    thì không."""

    def __init__(self, reason: str, retryable: bool):
        super().__init__(reason)
        self.retryable = retryable


class TelegramClient:
    """Client HTTP dùng chung một kết nối; `transport` chỉ truyền trong test (httpx.MockTransport)."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._http = httpx.AsyncClient(timeout=TIMEOUT_S, transport=transport)

    async def send(self, token: str, chat_id: str, text: str) -> None:
        """Gửi một tin văn bản thuần tới nhóm. Lỗi → TelegramError (không kèm URL/token)."""
        body = {"chat_id": chat_id, "text": text[:MAX_TEXT], "disable_web_page_preview": True}
        try:
            r = await self._http.post(API_URL.format(token=token), json=body)
        except httpx.HTTPError as exc:
            log.warning("Telegram lỗi mạng: %s", type(exc).__name__)
            raise TelegramError(f"Lỗi mạng: {type(exc).__name__}", retryable=True) from None
        if r.status_code == 200:
            return
        retryable = r.status_code == 429 or r.status_code >= 500
        try:
            detail = str(r.json().get("description", ""))[:200]
        except ValueError:
            detail = ""
        log.warning("Telegram trả HTTP %s", r.status_code)
        raise TelegramError(f"HTTP {r.status_code} {detail}".strip(), retryable=retryable)

    async def close(self) -> None:
        """Đóng kết nối HTTP (gọi khi tắt ứng dụng)."""
        await self._http.aclose()
