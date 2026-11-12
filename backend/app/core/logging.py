"""Cấu hình log cho cả tiến trình."""

import logging
import re

# Giá trị bí mật có thể nằm trong query string (firmware cũ gửi provision_key qua URL): che trước khi ghi log
_SENSITIVE_QUERY = re.compile(r"((?:provision_key|secret|token|claim_token|device_key)=)[^&\s\"]*", re.IGNORECASE)


def redact(text: str) -> str:
    """Thay giá trị của tham số nhạy cảm trong URL bằng ***."""
    return _SENSITIVE_QUERY.sub(r"\1***", text)


class RedactQueryFilter(logging.Filter):
    """Che bí mật trong đường dẫn của log truy cập uvicorn (args = client, method, path, http_version, status)."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(redact(a) if isinstance(a, str) else a for a in record.args)
        return True


def setup_logging(level: str) -> None:
    """Ghi log ra stdout theo một định dạng thống nhất (Docker thu log từ stdout)."""
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        force=True,
    )
    access = logging.getLogger("uvicorn.access")
    # Log truy cập của uvicorn quá nhiều với Gateway gửi mỗi 30 giây
    access.setLevel(logging.WARNING)
    if not any(isinstance(f, RedactQueryFilter) for f in access.filters):
        access.addFilter(RedactQueryFilter())  # bật lại log truy cập để gỡ lỗi cũng không lộ khóa
