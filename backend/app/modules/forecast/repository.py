"""Truy vấn SQL của module forecast. Không commit."""

from datetime import date, datetime

from sqlalchemy import Row, func, insert, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.forecast.models import Forecast, ForecastAttempt, ForecastInput, ForecastInputHistory, ForecastRun


async def lock_scheduled_run(
    session: AsyncSession, node_id: int, model_id: int, input_hour: datetime
) -> ForecastRun | None:
    """Lần chạy theo lịch của (node, model, giờ), khóa dòng; đang bị tiến trình khác khóa thì coi như không thấy."""
    stmt = (
        select(ForecastRun)
        .where(
            ForecastRun.node_id == node_id,
            ForecastRun.model_id == model_id,
            ForecastRun.input_hour == input_hour,
            ForecastRun.trigger == "schedule",
        )
        .with_for_update(skip_locked=True)
    )
    return (await session.scalars(stmt)).one_or_none()


async def scheduled_run_exists(session: AsyncSession, node_id: int, model_id: int, input_hour: datetime) -> bool:
    """Đã có lần chạy theo lịch (kể cả đang bị khóa) cho (node, model, giờ) chưa."""
    stmt = select(ForecastRun.id).where(
        ForecastRun.node_id == node_id,
        ForecastRun.model_id == model_id,
        ForecastRun.input_hour == input_hour,
        ForecastRun.trigger == "schedule",
    )
    return (await session.scalar(stmt)) is not None


async def insert_run(session: AsyncSession, **values: object) -> ForecastRun | None:
    """Tạo lần chạy; trùng lần chạy theo lịch (ux_forecast_runs_schedule) thì trả None, không lỗi."""
    stmt = pg_insert(ForecastRun).values(**values).on_conflict_do_nothing().returning(ForecastRun.id)
    run_id = await session.scalar(stmt)
    return None if run_id is None else await session.get(ForecastRun, run_id)


async def get_run(session: AsyncSession, run_id: int, *, for_update: bool = False) -> ForecastRun | None:
    """Một lần chạy theo id."""
    stmt = select(ForecastRun).where(ForecastRun.id == run_id)
    return (await session.scalars(stmt.with_for_update() if for_update else stmt)).one_or_none()


async def add_attempt(session: AsyncSession, **values: object) -> int:
    """Ghi một lần thử mới (đang chạy), trả id."""
    return await session.scalar(insert(ForecastAttempt).values(**values).returning(ForecastAttempt.id))


async def get_attempt(session: AsyncSession, attempt_id: int) -> ForecastAttempt | None:
    """Một lần thử theo id."""
    return await session.get(ForecastAttempt, attempt_id)


async def latest_attempt(session: AsyncSession, run_id: int) -> ForecastAttempt | None:
    """Lần thử gần nhất của một lần chạy."""
    stmt = (
        select(ForecastAttempt)
        .where(ForecastAttempt.run_id == run_id)
        .order_by(ForecastAttempt.attempt_no.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def insert_results(
    session: AsyncSession,
    forecasts: list[dict],
    features: dict,
    history: dict,
) -> None:
    """Ghi 24 mốc dự báo, feature đã dùng và các dòng giờ đã dùng của một lần chạy thành công."""
    await session.execute(insert(Forecast), forecasts)
    await session.execute(insert(ForecastInput).values(**features))
    await session.execute(insert(ForecastInputHistory).values(**history))


async def forecasts_of(session: AsyncSession, run_id: int) -> list[Forecast]:
    """Các mốc dự báo của một lần chạy, theo horizon."""
    stmt = select(Forecast).where(Forecast.run_id == run_id).order_by(Forecast.horizon_h)
    return list((await session.scalars(stmt)).all())


async def latest_success(session: AsyncSession, node_id: int, kinds: tuple[str, ...]) -> ForecastRun | None:
    """Lần chạy `ok` mới nhất được công khai (loại trong `kinds`), xếp theo input_hour rồi issued_at (R23)."""
    stmt = (
        select(ForecastRun)
        .where(ForecastRun.node_id == node_id, ForecastRun.status == "ok", ForecastRun.issue_kind.in_(kinds))
        .order_by(ForecastRun.input_hour.desc(), ForecastRun.issued_at.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def latest_run(session: AsyncSession, node_id: int) -> ForecastRun | None:
    """Lần chạy mới nhất của node, mọi trạng thái và loại (R23)."""
    stmt = (
        select(ForecastRun)
        .where(ForecastRun.node_id == node_id)
        .order_by(ForecastRun.input_hour.desc(), ForecastRun.started_at.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).one_or_none()


async def live_mae(
    session: AsyncSession, node_id: int, model_id: int, since: date, kinds: tuple[str, ...]
) -> dict[int, tuple[int, float]]:
    """{horizon: (số cặp, MAE)} thực tế của node và model từ ngày `since`, trên các loại phát hành `kinds`."""
    stmt = text(
        "SELECT horizon_h, sum(n) AS n, sum(sum_abs_err) AS abs_err FROM forecast_accuracy_daily "
        "WHERE node_id = :n AND model_id = :m AND day >= :since AND issue_kind = ANY(:kinds) GROUP BY horizon_h"
    )
    result = await session.execute(stmt, {"n": node_id, "m": model_id, "since": since, "kinds": list(kinds)})
    return {r.horizon_h: (int(r.n), r.abs_err / r.n) for r in result if r.n}


# ---------- Admin (backend_design 11.8, A6) ----------


async def search_runs(
    session: AsyncSession,
    node_id: int | None,
    status: str | None,
    issue_kind: str | None,
    start: datetime | None,
    end: datetime | None,
    offset: int,
    limit: int,
) -> tuple[list[ForecastRun], int]:
    """Lịch sử lần chạy lọc theo node, trạng thái, loại phát hành, giờ đầu vào trong (start, end]; mới → cũ."""
    where = []
    if node_id is not None:
        where.append(ForecastRun.node_id == node_id)
    if status is not None:
        where.append(ForecastRun.status == status)
    if issue_kind is not None:
        where.append(ForecastRun.issue_kind == issue_kind)
    if start is not None:
        where.append(ForecastRun.input_hour > start)
    if end is not None:
        where.append(ForecastRun.input_hour <= end)
    total = await session.scalar(select(func.count()).select_from(ForecastRun).where(*where))
    stmt = (
        select(ForecastRun)
        .where(*where)
        .order_by(ForecastRun.input_hour.desc(), ForecastRun.started_at.desc(), ForecastRun.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return list((await session.scalars(stmt)).all()), total or 0


async def latest_runs(session: AsyncSession, node_ids: list[int]) -> dict[int, ForecastRun]:
    """Lần chạy mới nhất (mọi loại, mọi trạng thái) của từng node: {node_id: lần chạy}."""
    if not node_ids:
        return {}
    stmt = (
        select(ForecastRun)
        .where(ForecastRun.node_id.in_(node_ids))
        .distinct(ForecastRun.node_id)
        .order_by(ForecastRun.node_id, ForecastRun.input_hour.desc(), ForecastRun.started_at.desc())
    )
    return {r.node_id: r for r in (await session.scalars(stmt)).all()}


async def attempts_of(session: AsyncSession, run_id: int) -> list[ForecastAttempt]:
    """Các lần thử của một lần chạy, theo thứ tự."""
    stmt = select(ForecastAttempt).where(ForecastAttempt.run_id == run_id).order_by(ForecastAttempt.attempt_no)
    return list((await session.scalars(stmt)).all())


async def input_of(session: AsyncSession, run_id: int) -> ForecastInput | None:
    """Feature đã dùng của một lần chạy thành công (giữ lâu dài)."""
    return (await session.scalars(select(ForecastInput).where(ForecastInput.run_id == run_id))).one_or_none()


async def input_history_of(session: AsyncSession, run_id: int) -> ForecastInputHistory | None:
    """Các dòng giờ đã dùng (còn trong 90 ngày)."""
    stmt = select(ForecastInputHistory).where(ForecastInputHistory.run_id == run_id)
    return (await session.scalars(stmt)).one_or_none()


ACCURACY_GROUPS = {"horizon": "horizon_h", "node": "node_id", "day": "day"}


async def accuracy(
    session: AsyncSession,
    group_by: str,
    start: date,
    end: date,
    node_id: int | None,
    exclude_nodes: list[int],
    issue_kinds: list[str],
    model_id: int | None,
) -> list[Row]:
    """Gộp `forecast_accuracy_daily` theo horizon / node / ngày trong [start, end]: n, MAE, RMSE, bias và MAE
    persistence trên các cặp có persistence (R34)."""
    key = ACCURACY_GROUPS[group_by]
    filters = ["day >= :start", "day <= :end", "issue_kind = ANY(:kinds)"]
    params: dict = {"start": start, "end": end, "kinds": issue_kinds}
    if node_id is not None:
        filters.append("node_id = :node")
        params["node"] = node_id
    if exclude_nodes:
        filters.append("NOT (node_id = ANY(:excluded))")
        params["excluded"] = exclude_nodes
    if model_id is not None:
        filters.append("model_id = :model")
        params["model"] = model_id
    stmt = text(
        f"SELECT {key} AS key, sum(n) AS n, sum(sum_abs_err) / sum(n) AS mae, sqrt(sum(sum_sq_err) / sum(n)) AS rmse, "
        "sum(sum_err) / sum(n) AS bias, sum(n_persistence) AS n_persistence, "
        "sum(sum_abs_err_persistence) / nullif(sum(n_persistence), 0) AS persistence_mae "
        f"FROM forecast_accuracy_daily WHERE {' AND '.join(filters)} GROUP BY {key} HAVING sum(n) > 0 ORDER BY {key}"
    )
    return list((await session.execute(stmt, params)).all())


async def compare(
    session: AsyncSession, node_id: int, horizon: int, start: datetime, end: datetime, issue_kinds: list[str]
) -> list[Row]:
    """Dự báo so với thực tế của một node và một mốc, giờ đích trong (start, end], cũ → mới."""
    stmt = (
        select(
            Forecast.target_hour,
            Forecast.input_hour,
            Forecast.predicted_aqi,
            Forecast.actual_aqi,
            Forecast.persistence_aqi,
            Forecast.run_id,
            ForecastRun.issue_kind,
        )
        .join(ForecastRun, ForecastRun.id == Forecast.run_id)
        .where(
            Forecast.node_id == node_id,
            Forecast.horizon_h == horizon,
            Forecast.target_hour > start,
            Forecast.target_hour <= end,
            ForecastRun.issue_kind.in_(issue_kinds),
        )
        .order_by(Forecast.target_hour, ForecastRun.issued_at)
    )
    return list((await session.execute(stmt)).all())
