"""Giới hạn số kết nối SSE (backend_design 14.2, R12): theo IP và toàn tiến trình, đọc từ app_settings."""

from collections import Counter

from app.core import settings_store

_by_ip: Counter[str] = Counter()
_total = 0


async def try_acquire(ip: str | None) -> bool:
    """Giữ một chỗ kết nối cho `ip`; False nếu đã đủ `sse_max_per_ip` hoặc `sse_max_total`."""
    global _total
    limits = await settings_store.get_many("sse_max_per_ip", "sse_max_total")
    key = ip or "?"
    if _total >= limits["sse_max_total"] or _by_ip[key] >= limits["sse_max_per_ip"]:
        return False
    _by_ip[key] += 1
    _total += 1
    return True


def release(ip: str | None) -> None:
    """Trả chỗ kết nối khi stream đóng (gọi trong finally)."""
    global _total
    key = ip or "?"
    if _by_ip[key] > 0:
        _by_ip[key] -= 1
        _total -= 1
        if _by_ip[key] == 0:
            del _by_ip[key]


_by_admin: Counter[int] = Counter()


async def try_acquire_admin(user_id: int) -> bool:
    """Giữ một chỗ stream Admin cho tài khoản; False nếu đã đủ `sse_max_per_admin` hoặc `sse_max_total`."""
    global _total
    limits = await settings_store.get_many("sse_max_per_admin", "sse_max_total")
    if _total >= limits["sse_max_total"] or _by_admin[user_id] >= limits["sse_max_per_admin"]:
        return False
    _by_admin[user_id] += 1
    _total += 1
    return True


def release_admin(user_id: int) -> None:
    """Trả chỗ stream Admin (gọi trong finally)."""
    global _total
    if _by_admin[user_id] > 0:
        _by_admin[user_id] -= 1
        _total -= 1
        if _by_admin[user_id] == 0:
            del _by_admin[user_id]


def current() -> dict:
    """Số kết nối đang mở (cho test và trang Hệ thống)."""
    return {"total": _total, "by_ip": dict(_by_ip), "by_admin": dict(_by_admin)}
