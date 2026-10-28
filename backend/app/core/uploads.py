"""Đọc upload multipart có giới hạn số byte thật (backend_design 14.2): đếm byte đọc từ socket, không tin
Content-Length (có thể thiếu hoặc sai), dừng ngay khi vượt.
"""

from collections.abc import AsyncGenerator

from fastapi import Request
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

MULTIPART_OVERHEAD = 64 * 1024  # ranh giới, header của phần file và các trường nhỏ


class UploadTooLarge(Exception):
    """Body vượt giới hạn."""


class UploadInvalid(Exception):
    """Không phải multipart hợp lệ, hoặc thiếu trường file."""


async def read_upload(request: Request, field: str, max_bytes: int) -> tuple[bytes, dict[str, str]]:
    """(nội dung file `field`, các trường text khác). File > `max_bytes` → UploadTooLarge."""
    limit = max_bytes + MULTIPART_OVERHEAD
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise UploadTooLarge

    async def capped() -> AsyncGenerator[bytes, None]:
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > limit:
                raise UploadTooLarge
            yield chunk

    if not request.headers.get("content-type", "").startswith("multipart/form-data"):
        raise UploadInvalid("cần multipart/form-data")
    parser = MultiPartParser(request.headers, capped(), max_files=1, max_fields=5, max_part_size=1024)
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        raise UploadInvalid(exc.message) from None
    try:
        upload = form.get(field)
        if not isinstance(upload, UploadFile):
            raise UploadInvalid(f"thiếu file '{field}'")
        data = await upload.read()
        if len(data) > max_bytes:
            raise UploadTooLarge
        return data, {k: v for k, v in form.items() if isinstance(v, str)}
    finally:
        await form.close()
