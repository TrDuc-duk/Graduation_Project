"""Khóa advisory dạng hai số (lớp, khóa) (database_design 8.3).

Lớp 1: job (khóa phiên); lớp 2: địa chỉ node `mạng × 256 + địa chỉ` (khóa transaction); lớp 3: đường ống giờ;
lớp 4: sửa `app_settings` (khóa transaction).
"""

from collections.abc import AsyncIterator, Iterable
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_engine

JOB_CLASS = 1
NODE_ADDRESS_CLASS = 2
PIPELINE_CLASS = 3
SETTINGS_CLASS = 4

# Mã job (database_design 8.4)
JOB_CODES = {
    "hourly_pipeline": 1,
    "hourly_rollup": 2,
    "outbox_dispatcher": 3,
    "device_status": 4,
    "interval_stats": 5,
    "notify_retry": 6,
    "cleanup": 7,
    "rate_counters_gc": 8,
}


def address_key(lora_network_id: int, lora_addr: int) -> int:
    """Khóa của một địa chỉ node: mạng × 256 + địa chỉ (địa chỉ 1–255, nên 0 còn trống)."""
    return lora_network_id * 256 + lora_addr


async def node_address_locks(session: AsyncSession, keys: Iterable[int]) -> None:
    """Khóa các địa chỉ node đến hết transaction, theo thứ tự tăng dần để không deadlock (R10)."""
    for key in sorted(set(keys)):
        await session.execute(text("SELECT pg_advisory_xact_lock(:c, :k)"), {"c": NODE_ADDRESS_CLASS, "k": key})


async def settings_lock(session: AsyncSession) -> None:
    """Khóa (4, 0) đến hết transaction: mỗi lần chỉ một request sửa cấu hình, tránh hai lần lưu song song cùng
    qua kiểm tra rồi ghi ra cặp giá trị sai (vd ngưỡng cảnh báo ổ đĩa ≥ ngưỡng nghiêm trọng)."""
    await session.execute(text("SELECT pg_advisory_xact_lock(:c, 0)"), {"c": SETTINGS_CLASS})


@asynccontextmanager
async def job_lock(job: str) -> AsyncIterator[bool]:
    """Thử giữ khóa job trên một kết nối riêng; trả True nếu lấy được, False nếu job khác đang chạy.

    Khóa phiên không tự nhả khi transaction kết thúc, nên luôn nhả trong finally (backend_design 10).
    """
    async with _session_lock(JOB_CLASS, JOB_CODES[job]) as got:
        yield got


@asynccontextmanager
async def pipeline_lock() -> AsyncIterator[bool]:
    """Khóa (3, 0) của đường ống giờ (backend_design 7.1): chỉ một lượt chạy đường ống tại một thời điểm."""
    async with _session_lock(PIPELINE_CLASS, 0) as got:
        yield got


@asynccontextmanager
async def _session_lock(cls: int, key: int) -> AsyncIterator[bool]:
    """Thử giữ khóa phiên (cls, key) trên một kết nối riêng mượn từ pool, nhả trong finally rồi mới trả kết nối."""
    async with get_engine().connect() as conn:
        got = await conn.scalar(text("SELECT pg_try_advisory_lock(:c, :k)"), {"c": cls, "k": key})
        await conn.commit()
        try:
            yield bool(got)
        finally:
            if got:
                await conn.execute(text("SELECT pg_advisory_unlock(:c, :k)"), {"c": cls, "k": key})
                await conn.commit()
