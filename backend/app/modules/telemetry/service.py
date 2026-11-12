"""Giao diện của module telemetry: lưu/tra số đo thô và log ingest."""

from datetime import datetime, timedelta

from sqlalchemy import Row, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import run_in_transaction
from app.modules.telemetry import repository
from app.modules.telemetry.models import Measurement

# Không bao giờ lưu secret của thiết bị vào log (backend_design 14.4)
SECRET_FIELDS = ("secret", "provision_key", "claim_token")


def strip_secrets(body: dict | None) -> dict | None:
    """Bản sao body đã bỏ secret/provision_key để lưu vào ingest_batches.payload."""
    if not isinstance(body, dict):
        return None
    return {k: v for k, v in body.items() if k not in SECRET_FIELDS}


async def start_batch(session: AsyncSession, **fields: object) -> int:
    """Ghi dòng ingest_batches ở đầu transaction ingest (để số đo tham chiếu batch_id); trả id."""
    return await repository.insert_batch(session, **fields)


async def finish_batch(session: AsyncSession, batch_id: int, received_at: datetime, **fields: object) -> None:
    """Điền thống kê cuối cùng cho batch."""
    await repository.update_batch(session, batch_id, received_at, **fields)


async def log_batch(session: AsyncSession, **fields: object) -> int:
    """Ghi một dòng ingest_batches hoàn chỉnh (heartbeat, provision)."""
    return await repository.insert_batch(session, **fields)


async def log_batch_now(**fields: object) -> None:
    """Ghi ingest_batches trong transaction riêng: dùng khi request bị từ chối hoặc transaction chính lỗi."""
    await run_in_transaction(lambda s: repository.insert_batch(s, **fields))


async def insert_measurements(session: AsyncSession, rows: list[dict]) -> list[int]:
    """Lưu số đo; trả id theo thứ tự."""
    return await repository.insert_measurements(session, rows)


async def find_matching_copies(
    session: AsyncSession, node_id: int, hashes: list[int], received_since: datetime
) -> list[Row]:
    """Bản sao còn hiệu lực của node khớp payload_hash trong cửa sổ thời gian (chống trùng, mục 6.5)."""
    if not hashes:
        return []
    return await repository.find_copies(session, node_id, hashes, received_since)


async def mark_superseded(session: AsyncSession, keys: list[tuple[int, datetime]], at: datetime) -> None:
    """Đánh dấu các bản bị thay (khóa gồm measured_at, nên bên gọi biết giờ nào cần tính lại)."""
    await repository.mark_superseded(session, keys, at)


async def nodes_with_trusted_data(session: AsyncSession, since: datetime) -> list[int]:
    """Node có số đo đáng tin nhận được từ `since`."""
    return await repository.nodes_with_trusted_data(session, since)


async def trusted_with_batch(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Số đo đáng tin của node kèm thông tin batch, theo thứ tự nhận (để tính chu kỳ đo được)."""
    return await repository.trusted_with_batch(session, node_id, since)


async def readings(session: AsyncSession, node_id: int, since: datetime, limit: int) -> list[Measurement]:
    """Số đo còn hiệu lực của node từ `since` (cũ → mới), tối đa `limit` dòng gần nhất."""
    return await repository.readings(session, node_id, since, limit)


async def hourly_means(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Trung bình theo giờ (nhãn h = cửa sổ (h−1, h]) của số đo dùng được cho tổng hợp, từ `since`."""
    return await repository.hourly_means(session, node_id, since)


async def latest_reading(session: AsyncSession, node_id: int) -> Measurement | None:
    """Số đo còn hiệu lực mới nhất của node, hoặc None."""
    return await repository.latest_reading(session, node_id)


async def latest_trusted_reading(session: AsyncSession, node_id: int) -> Measurement | None:
    """Số đo mới nhất dùng được cho "hiện tại" (bỏ bản cách ly, nghi dữ liệu cũ, bị thay thế), hoặc None."""
    return await repository.latest_trusted_reading(session, node_id)


async def trusted_series(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Chuỗi số đo dùng được cho tổng hợp từ `since` (measured_at, aqi_instant, pm25, pm10, nhiệt độ, độ ẩm)."""
    return await repository.trusted_series(session, node_id, since)


async def last_trusted_pm25(session: AsyncSession, node_id: int, since: datetime) -> float | None:
    """PM2.5 đáng tin gần nhất của node từ `since`."""
    return await repository.last_trusted_pm25(session, node_id, since)


async def samples_for_hours(
    session: AsyncSession, node_id: int, start: datetime, end: datetime, cutoff: datetime | None = None
) -> list[Row]:
    """Số đo dùng để tổng hợp giờ trong (start, end]; `cutoff` = tính theo trạng thái tại thời điểm đó (as-of)."""
    return await repository.samples_for_hours(session, node_id, start, end, cutoff)


async def nodes_with_samples(session: AsyncSession, start: datetime, end: datetime) -> list[int]:
    """Node có số đo còn hiệu lực với measured_at trong (start, end] (để đóng/tổng hợp giờ)."""
    return await repository.nodes_with_samples(session, start, end)


async def public_raw(session: AsyncSession, node_id: int, start: datetime, end: datetime, limit: int) -> list[Row]:
    """Số đo thô tin cậy trong (start, end] cho biểu đồ công khai (tối đa `limit` điểm)."""
    return await repository.public_raw(session, node_id, start, end, limit)


async def bucket_means(session: AsyncSession, node_id: int, start: datetime, end: datetime, minutes: int) -> list[Row]:
    """Trung bình số đo tin cậy theo khung `minutes` phút, nhãn = cuối khung."""
    return await repository.bucket_means(session, node_id, start, end, minutes)


async def trust_gateway_data(session: AsyncSession, gateway_id: str, approved_at: datetime) -> list[Row]:
    """Dữ liệu qua Gateway vừa được duyệt hết cách ly (mục 6.5, 14.1); trả các bản còn hiệu lực vừa được tin cậy."""
    return await repository.trust_gateway_data(session, gateway_id, approved_at)


async def measurement_counts(session: AsyncSession, column: str, keys: list) -> dict:
    """{node_id hoặc gateway_id: (số bản ghi còn hiệu lực, lần đo gần nhất)}."""
    return await repository.measurement_counts(session, column, keys)


async def latest_batch(session: AsyncSession, gateway_id: str):
    """Batch telemetry gần nhất của Gateway (để Admin xem payload mẫu khi duyệt)."""
    return await repository.latest_batch(session, gateway_id)


async def admin_readings(
    session: AsyncSession, node_id: int, start: datetime, end: datetime, page: int, page_size: int
) -> tuple[list, int]:
    """Số đo thô cho Admin (kể cả bản bị loại, kèm cờ), mới → cũ, phân trang."""
    return await repository.admin_readings(session, node_id, start, end, (page - 1) * page_size, page_size)


async def battery_series(session: AsyncSession, node_id: int, start: datetime, end: datetime) -> list[Row]:
    """Chuỗi pin: ≤ 2 ngày trả từng số đo, dài hơn thì trung bình theo giờ (pin đổi chậm, giữ response nhỏ)."""
    bucket = None if end - start <= timedelta(days=2) else 60
    return await repository.battery_series(session, node_id, start, end, bucket)


async def search_batches(session: AsyncSession, page: int, page_size: int, **filters) -> tuple[list, int]:
    """Nhật ký telemetry có lọc (gateway_id, kind, status, stale, start, end), mới → cũ."""
    return await repository.search_batches(session, offset=(page - 1) * page_size, limit=page_size, **filters)


async def batch_detail(session: AsyncSession, batch_id: int):
    """(batch, các số đo đã lưu từ batch) hoặc None."""
    batch = await repository.get_batch(session, batch_id)
    if batch is None:
        return None
    return batch, await repository.measurements_of_batch(session, batch.id, batch.received_at)


async def ingest_stats(session: AsyncSession, since: datetime) -> dict:
    """Thống kê nhật ký telemetry từ `since` (Admin Tổng quan)."""
    return await repository.ingest_stats(session, since)


async def trusted_by_ids(session: AsyncSession, node_id: int, ids: list[int]) -> list[Measurement]:
    """Số đo đáng tin của node theo id (cảnh báo theo mẫu), theo (measured_at, id) tăng dần."""
    return await repository.trusted_by_ids(session, node_id, ids)


async def stream_readings(session: AsyncSession, node_id: int, start: datetime, end: datetime):
    """Số đo thô của node trong (start, end], cũ → mới, đọc dần theo từng phần (xuất CSV không nạp hết vào bộ nhớ)."""
    stmt = (
        select(Measurement)
        .where(Measurement.node_id == node_id, Measurement.measured_at > start, Measurement.measured_at <= end)
        .order_by(Measurement.measured_at, Measurement.id)
    )
    result = await session.stream_scalars(stmt.execution_options(yield_per=1000))
    async for m in result:
        yield m
