"""Handler outbox của module alerts (backend_design 6.9, 9.1)."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import outbox, timeutil
from app.modules.alerts import service


async def on_measurements_ingested(session: AsyncSession, payload: dict) -> None:
    """`measurements_ingested {batch_id, node_id, measurement_ids, has_trusted}`: cảnh báo theo mẫu; có bản ghi đáng
    tin thì đóng cảnh báo mất kết nối của node. Idempotent nhờ mốc đã xử lý (chạy lại không đổi gì thêm)."""
    node_id = int(payload["node_id"])
    await service.evaluate_samples(session, node_id, [int(i) for i in payload.get("measurement_ids") or []])
    if payload.get("has_trusted"):
        await service.close_node_offline(session, node_id, timeutil.now())


def register() -> None:
    """Đăng ký handler (gọi một lần khi khởi tạo ứng dụng, trước khi dispatcher chạy)."""
    outbox.register_handler("measurements_ingested", on_measurements_ingested)
