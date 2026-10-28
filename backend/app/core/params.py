"""Kiểm tra tham số dùng chung của các API Admin."""

from datetime import datetime, timedelta

from app.core import timeutil
from app.core.errors import AppError
from app.core.i18n import t


def time_range(
    lang: str, from_: datetime | None, to: datetime | None, default: timedelta, limit: timedelta
) -> tuple[datetime, datetime]:
    """Khoảng (from, to] theo UTC: mặc định `default` tính tới bây giờ; không có múi giờ = giờ Việt Nam.
    from ≥ to → 422 INVALID_PARAMS; dài quá `limit` → 422 RANGE_TOO_LARGE (kèm `max_days`)."""
    end = timeutil.as_utc(to) if to else timeutil.now()
    start = timeutil.as_utc(from_) if from_ else end - default
    if start >= end:
        raise bad_range(lang)
    if end - start > limit:
        params = {"max_days": limit.days}
        raise AppError("RANGE_TOO_LARGE", 422, t("errors.RANGE_TOO_LARGE_ADMIN", lang, **params), params)
    return start, end


def bad_range(lang: str) -> AppError:
    """Lỗi from không trước to."""
    return AppError("INVALID_PARAMS", 422, t("errors.INVALID_PARAMS", lang), {"from": "phải trước to"})
