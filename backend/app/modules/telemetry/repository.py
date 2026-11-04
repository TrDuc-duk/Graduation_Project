"""Truy vấn SQL của module telemetry. Không commit."""

from datetime import datetime, timedelta

from sqlalchemy import ColumnElement, Row, and_, func, insert, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.telemetry.models import IngestBatch, Measurement
from app.modules.telemetry.qc import EXCLUDE_MASK, QcFlag


async def insert_batch(session: AsyncSession, **fields: object) -> int:
    """Thêm một dòng ingest_batches, trả id."""
    return await session.scalar(insert(IngestBatch).values(**fields).returning(IngestBatch.id))


async def update_batch(session: AsyncSession, batch_id: int, received_at: datetime, **fields: object) -> None:
    """Cập nhật thống kê của một batch đã ghi."""
    await session.execute(
        update(IngestBatch).where(IngestBatch.id == batch_id, IngestBatch.received_at == received_at).values(**fields)
    )


async def insert_measurements(session: AsyncSession, rows: list[dict]) -> list[int]:
    """Chèn nhiều số đo, trả id theo đúng thứ tự `rows`."""
    if not rows:
        return []
    stmt = insert(Measurement).returning(Measurement.id, sort_by_parameter_order=True)
    return list((await session.scalars(stmt, rows)).all())


async def find_copies(session: AsyncSession, node_id: int, hashes: list[int], received_since: datetime) -> list[Row]:
    """Bản sao còn hiệu lực (chưa SUPERSEDED) của node có payload_hash trong `hashes`, nhận từ `received_since`.

    Điều kiện measured_at ≥ received_since − 1 ngày để TimescaleDB chỉ quét chunk gần (database_design 6).
    """
    stmt = select(
        Measurement.id, Measurement.measured_at, Measurement.received_at, Measurement.payload_hash, Measurement.qc_flags
    ).where(
        Measurement.node_id == node_id,
        Measurement.payload_hash.in_(hashes),
        Measurement.received_at >= received_since,
        Measurement.measured_at >= received_since - timedelta(days=1),
        Measurement.superseded_at.is_(None),
    )
    return list((await session.execute(stmt)).all())


async def mark_superseded(session: AsyncSession, keys: list[tuple[int, datetime]], at: datetime) -> None:
    """Gắn cờ SUPERSEDED và superseded_at cho các bản bị bản sao tốt hơn thay (luôn đi cùng nhau, R21)."""
    for mid, measured_at in keys:
        await session.execute(
            update(Measurement)
            .where(Measurement.id == mid, Measurement.measured_at == measured_at)
            .values(qc_flags=Measurement.qc_flags.op("|")(int(QcFlag.SUPERSEDED)), superseded_at=at)
        )


async def nodes_with_trusted_data(session: AsyncSession, since: datetime) -> list[int]:
    """Node có số đo đáng tin nhận từ `since`."""
    stmt = (
        select(Measurement.node_id)
        .where(
            Measurement.received_at >= since,
            Measurement.measured_at >= since - timedelta(days=1),
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .distinct()
    )
    return list((await session.scalars(stmt)).all())


async def trusted_with_batch(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Số đo đáng tin của node từ `since`, kèm thông tin batch (nghi cũ, số lần thử), theo thứ tự nhận."""
    stmt = (
        select(
            Measurement.gateway_id,
            Measurement.batch_id,
            Measurement.received_at,
            Measurement.seq,
            Measurement.msg_id,
            Measurement.time_source,
            IngestBatch.stale_suspected,
            IngestBatch.attempts,
        )
        .join(
            IngestBatch,
            (IngestBatch.id == Measurement.batch_id) & (IngestBatch.received_at == Measurement.received_at),
        )
        .where(
            Measurement.node_id == node_id,
            Measurement.received_at >= since,
            Measurement.measured_at >= since - timedelta(days=1),
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .order_by(Measurement.received_at, Measurement.seq)
    )
    return list((await session.execute(stmt)).all())


async def readings(session: AsyncSession, node_id: int, since: datetime, limit: int) -> list[Measurement]:
    """Số đo còn hiệu lực (bỏ bản SUPERSEDED) của node có measured_at từ `since`, cũ → mới, tối đa `limit` dòng."""
    stmt = (
        select(Measurement)
        .where(Measurement.node_id == node_id, Measurement.measured_at >= since, Measurement.superseded_at.is_(None))
        .order_by(Measurement.measured_at.desc(), Measurement.received_at.desc(), Measurement.seq.desc())
        .limit(limit)
    )
    return list(reversed((await session.scalars(stmt)).all()))


async def hourly_means(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Trung bình theo giờ của số đo dùng được cho tổng hợp (không mang cờ EXCLUDE_MASK) có measured_at > `since`.

    Nhãn giờ `h` là cửa sổ (h−1, h] (backend_design 11.4); giờ không có số đo thì không có dòng.
    """
    stmt = text(
        "SELECT time_bucket('1 hour', measured_at - interval '1 microsecond') + interval '1 hour' AS hour, "
        "count(*) AS n_samples, avg(pm25) AS pm25, avg(pm10) AS pm10, "
        "avg(co2)::double precision AS co2, avg(tvoc)::double precision AS tvoc, "
        "avg(temperature) AS temperature, avg(humidity) AS humidity "
        "FROM measurements "
        "WHERE node_id = :node_id AND measured_at > :since AND superseded_at IS NULL AND qc_flags & :mask = 0 "
        "GROUP BY 1 ORDER BY 1"
    )
    params = {"node_id": node_id, "since": since, "mask": int(EXCLUDE_MASK)}
    return list((await session.execute(stmt, params)).all())


async def latest_reading(session: AsyncSession, node_id: int) -> Measurement | None:
    """Số đo còn hiệu lực mới nhất của node (theo thời điểm nhận)."""
    stmt = (
        select(Measurement)
        .where(Measurement.node_id == node_id, Measurement.superseded_at.is_(None))
        .order_by(Measurement.received_at.desc(), Measurement.seq.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def latest_trusted_reading(session: AsyncSession, node_id: int) -> Measurement | None:
    """Số đo mới nhất (theo thời điểm nhận) dùng được cho số đo hiện tại: không mang cờ EXCLUDE_MASK."""
    stmt = (
        select(Measurement)
        .where(Measurement.node_id == node_id, Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0)
        .order_by(Measurement.received_at.desc(), Measurement.seq.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def trusted_series(session: AsyncSession, node_id: int, since: datetime) -> list[Row]:
    """Các số đo dùng được cho tổng hợp có measured_at > `since` (cũ → mới), chỉ các cột môi trường."""
    stmt = (
        select(
            Measurement.measured_at,
            Measurement.aqi_instant,
            Measurement.pm25,
            Measurement.pm10,
            Measurement.temperature,
            Measurement.humidity,
        )
        .where(
            Measurement.node_id == node_id,
            Measurement.measured_at > since,
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .order_by(Measurement.measured_at)
    )
    return list((await session.execute(stmt)).all())


async def last_trusted_pm25(session: AsyncSession, node_id: int, since: datetime) -> float | None:
    """PM2.5 của số đo đáng tin mới nhất từ `since` (để xét PM_SPIKE)."""
    stmt = (
        select(Measurement.pm25)
        .where(
            Measurement.node_id == node_id,
            Measurement.measured_at >= since,
            Measurement.pm25.is_not(None),
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .order_by(Measurement.measured_at.desc(), Measurement.received_at.desc(), Measurement.seq.desc())
        .limit(1)
    )
    return await session.scalar(stmt)


def as_of_filter(cutoff: datetime | None) -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    """Điều kiện chọn bản ghi theo trạng thái tại `cutoff` (backend_design 7, R21); trả (được chọn, bị loại).

    - Được chọn: đã nhận (`received_at ≤ cutoff`) và chưa bị bản sao tốt hơn thay tại lúc đó.
    - Bị loại (chỉ đếm `n_excluded`): batch nghi cũ (`TIME_UNRELIABLE`, đặt lúc nhận, không đổi) hoặc
      chưa được tin cậy tại lúc đó (`trusted_at` NULL hoặc sau cutoff).
    `cutoff=None` là trạng thái hiện tại, tương đương as-of "bây giờ" vì cờ luôn khớp hai cột thời điểm (CHECK).
    """
    unreliable = Measurement.qc_flags.op("&")(int(QcFlag.TIME_UNRELIABLE)) != 0
    if cutoff is None:
        selected = Measurement.superseded_at.is_(None)
        untrusted = Measurement.trusted_at.is_(None)
    else:
        selected = and_(
            Measurement.received_at <= cutoff,
            or_(Measurement.superseded_at.is_(None), Measurement.superseded_at > cutoff),
        )
        untrusted = or_(Measurement.trusted_at.is_(None), Measurement.trusted_at > cutoff)
    return selected, or_(unreliable, untrusted)


async def samples_for_hours(
    session: AsyncSession, node_id: int, start: datetime, end: datetime, cutoff: datetime | None
) -> list[Row]:
    """Số đo của node có measured_at trong (start, end], chọn theo `as_of_filter(cutoff)`, cũ → mới.

    Mỗi dòng có cột `excluded` cho biết mẫu bị loại khỏi giá trị trung bình.
    """
    selected, excluded = as_of_filter(cutoff)
    stmt = (
        select(
            Measurement.measured_at,
            Measurement.received_at,
            Measurement.max_age_s,
            Measurement.qc_flags,
            excluded.label("excluded"),
            Measurement.pm25,
            Measurement.pm10,
            Measurement.temperature,
            Measurement.humidity,
            Measurement.co2,
            Measurement.tvoc,
        )
        .where(
            Measurement.node_id == node_id, Measurement.measured_at > start, Measurement.measured_at <= end, selected
        )
        .order_by(Measurement.measured_at, Measurement.id)
    )
    return list((await session.execute(stmt)).all())


async def nodes_with_samples(session: AsyncSession, start: datetime, end: datetime) -> list[int]:
    """Node có số đo còn hiệu lực (kể cả bản bị loại) với measured_at trong (start, end]."""
    stmt = (
        select(Measurement.node_id)
        .where(Measurement.measured_at > start, Measurement.measured_at <= end, Measurement.superseded_at.is_(None))
        .distinct()
    )
    return list((await session.scalars(stmt)).all())


async def public_raw(session: AsyncSession, node_id: int, start: datetime, end: datetime, limit: int) -> list[Row]:
    """Số đo thô dùng được cho trang công khai trong (start, end]: bỏ bản mang cờ EXCLUDE_MASK, cũ → mới."""
    stmt = (
        select(
            Measurement.measured_at,
            Measurement.aqi_instant,
            Measurement.pm25,
            Measurement.pm10,
            Measurement.temperature,
            Measurement.humidity,
            Measurement.co2,
            Measurement.tvoc,
        )
        .where(
            Measurement.node_id == node_id,
            Measurement.measured_at > start,
            Measurement.measured_at <= end,
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .order_by(Measurement.measured_at, Measurement.id)
        .limit(limit)
    )
    return list((await session.execute(stmt)).all())


async def bucket_means(session: AsyncSession, node_id: int, start: datetime, end: datetime, minutes: int) -> list[Row]:
    """Trung bình theo khung `minutes` phút (`time_bucket`) của số đo dùng được trong (start, end].

    Nhãn khung là thời điểm cuối: khung (t − minutes, t] mang nhãn t, cùng quy ước với dữ liệu giờ.
    """
    stmt = text(
        "SELECT time_bucket(make_interval(mins => :m), measured_at - interval '1 microsecond') "
        "+ make_interval(mins => :m) AS bucket_end, count(*) AS n, avg(pm25) AS pm25, avg(pm10) AS pm10, "
        "avg(temperature) AS temperature, avg(humidity) AS humidity, "
        "avg(co2)::double precision AS co2, avg(tvoc)::double precision AS tvoc "
        "FROM measurements WHERE node_id = :node_id AND measured_at > :start AND measured_at <= :end "
        "AND qc_flags & :mask = 0 GROUP BY 1 ORDER BY 1"
    )
    params = {"m": minutes, "node_id": node_id, "start": start, "end": end, "mask": int(EXCLUDE_MASK)}
    return list((await session.execute(stmt, params)).all())


async def trust_gateway_data(session: AsyncSession, gateway_id: str, approved_at: datetime) -> list[Row]:
    """Bỏ cờ UNTRUSTED_GATEWAY khỏi dữ liệu đã nhận qua Gateway và đặt trusted_at (R21: luôn ≥ received_at).

    Trả các bản vừa được tin cậy (còn hiệu lực): id, node_id, measured_at, received_at, payload_hash, battery, msg_id.
    """
    stmt = text(
        "UPDATE measurements SET qc_flags = qc_flags & ~CAST(:bit AS integer), "
        "trusted_at = greatest(CAST(:at AS timestamptz), received_at) "
        "WHERE gateway_id = :g AND qc_flags & :bit <> 0 "
        "RETURNING id, node_id, measured_at, received_at, payload_hash, battery_pct, msg_id, qc_flags, superseded_at"
    )
    rows = await session.execute(stmt, {"bit": int(QcFlag.UNTRUSTED_GATEWAY), "at": approved_at, "g": gateway_id})
    return [r for r in rows.all() if r.superseded_at is None]


async def measurement_counts(session: AsyncSession, column: str, keys: list) -> dict:
    """Số bản ghi còn hiệu lực và lần đo gần nhất theo `node_id` hoặc `gateway_id`: {khóa: (số, lần cuối)}."""
    col = {"node_id": Measurement.node_id, "gateway_id": Measurement.gateway_id}[column]
    if not keys:
        return {}
    stmt = (
        select(col, func.count(), func.max(Measurement.measured_at))
        .where(col.in_(keys), Measurement.superseded_at.is_(None))
        .group_by(col)
    )
    return {k: (n, last) for k, n, last in (await session.execute(stmt)).all()}


async def latest_batch(session: AsyncSession, gateway_id: str) -> IngestBatch | None:
    """Batch telemetry gần nhất của Gateway (payload gốc đã bỏ secret)."""
    stmt = (
        select(IngestBatch)
        .where(IngestBatch.gateway_id == gateway_id, IngestBatch.kind == "telemetry")
        .order_by(IngestBatch.received_at.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def admin_readings(
    session: AsyncSession, node_id: int, start: datetime, end: datetime, offset: int, limit: int
) -> tuple[list[Measurement], int]:
    """Mọi số đo thô của node trong (start, end] kể cả bản bị loại/cách ly/bị thay (Admin xem cờ), mới → cũ."""
    where = (Measurement.node_id == node_id, Measurement.measured_at > start, Measurement.measured_at <= end)
    total = await session.scalar(select(func.count()).select_from(Measurement).where(*where))
    stmt = (
        select(Measurement)
        .where(*where)
        .order_by(Measurement.measured_at.desc(), Measurement.received_at.desc(), Measurement.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return list((await session.scalars(stmt)).all()), total or 0


async def battery_series(
    session: AsyncSession, node_id: int, start: datetime, end: datetime, bucket_minutes: int | None
) -> list[Row]:
    """Chuỗi pin (time, battery) từ số đo dùng được trong (start, end], cũ → mới. Có `bucket_minutes` thì lấy
    trung bình theo khung, nhãn = cuối khung (cùng quy ước dữ liệu giờ)."""
    params = {"node_id": node_id, "start": start, "end": end, "mask": int(EXCLUDE_MASK)}
    where = (
        "FROM measurements WHERE node_id = :node_id AND measured_at > :start AND measured_at <= :end "
        "AND qc_flags & :mask = 0 AND battery_pct IS NOT NULL"
    )
    if bucket_minutes is None:
        sql = f"SELECT measured_at AS time, battery_pct::double precision AS battery {where} ORDER BY measured_at, id"
    else:
        params["m"] = bucket_minutes
        sql = (
            "SELECT time_bucket(make_interval(mins => :m), measured_at - interval '1 microsecond') "
            f"+ make_interval(mins => :m) AS time, avg(battery_pct)::double precision AS battery {where} "
            "GROUP BY 1 ORDER BY 1"
        )
    return list((await session.execute(text(sql), params)).all())


# Trạng thái batch để lọc nhật ký: ok = 2xx không bản nào bị từ chối; partial = 2xx có bản bị từ chối; error = ≥ 400
BATCH_STATUS = {
    "ok": and_(IngestBatch.http_status < 300, IngestBatch.rejected == 0),
    "partial": and_(IngestBatch.http_status < 300, IngestBatch.rejected > 0),
    "error": IngestBatch.http_status >= 400,
}


async def search_batches(
    session: AsyncSession,
    gateway_id: str | None,
    kind: str | None,
    status: str | None,
    stale: bool | None,
    start: datetime | None,
    end: datetime | None,
    offset: int,
    limit: int,
) -> tuple[list[IngestBatch], int]:
    """Nhật ký telemetry (ingest_batches, giữ 14 ngày), mới → cũ, phân trang."""
    where = []
    if gateway_id is not None:
        where.append(IngestBatch.gateway_id == gateway_id)
    if kind is not None:
        where.append(IngestBatch.kind == kind)
    if status is not None:
        where.append(BATCH_STATUS[status])
    if stale is not None:
        where.append(IngestBatch.stale_suspected.is_(stale))
    if start is not None:
        where.append(IngestBatch.received_at > start)
    if end is not None:
        where.append(IngestBatch.received_at <= end)
    total = await session.scalar(select(func.count()).select_from(IngestBatch).where(*where))
    stmt = (
        select(IngestBatch)
        .where(*where)
        .order_by(IngestBatch.received_at.desc(), IngestBatch.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return list((await session.scalars(stmt)).all()), total or 0


async def get_batch(session: AsyncSession, batch_id: int) -> IngestBatch | None:
    """Một batch theo id (id duy nhất nhờ IDENTITY; khóa chính gồm cả received_at vì là hypertable)."""
    return (await session.scalars(select(IngestBatch).where(IngestBatch.id == batch_id))).one_or_none()


async def measurements_of_batch(session: AsyncSession, batch_id: int, received_at: datetime) -> list[Measurement]:
    """Các số đo được lưu từ một batch, theo thứ tự trong payload."""
    stmt = (
        select(Measurement)
        .where(Measurement.batch_id == batch_id, Measurement.received_at == received_at)
        .order_by(Measurement.seq)
    )
    return list((await session.scalars(stmt)).all())


async def ingest_stats(session: AsyncSession, since: datetime) -> dict:
    """Thống kê ingest từ `since`: số batch, bản ghi nhận/trùng/từ chối, batch lỗi, batch nghi dữ liệu cũ."""
    row = (
        await session.execute(
            text(
                "SELECT count(*) AS batches, coalesce(sum(accepted), 0) AS accepted, "
                "coalesce(sum(duplicates), 0) AS duplicates, coalesce(sum(rejected), 0) AS rejected, "
                "count(*) FILTER (WHERE http_status >= 400) AS error_batches, "
                "count(*) FILTER (WHERE stale_suspected) AS stale_batches "
                "FROM ingest_batches WHERE received_at > :t AND kind = 'telemetry'"
            ),
            {"t": since},
        )
    ).one()
    return {k: int(v) for k, v in row._mapping.items()}


async def trusted_by_ids(session: AsyncSession, node_id: int, ids: list[int]) -> list[Measurement]:
    """Số đo đáng tin (không mang cờ EXCLUDE_MASK) của node trong danh sách id, theo (measured_at, id) tăng dần."""
    if not ids:
        return []
    stmt = (
        select(Measurement)
        .where(
            Measurement.node_id == node_id,
            Measurement.id.in_(ids),
            Measurement.qc_flags.op("&")(int(EXCLUDE_MASK)) == 0,
        )
        .order_by(Measurement.measured_at, Measurement.id)
    )
    return list((await session.scalars(stmt)).all())
