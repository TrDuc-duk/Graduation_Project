"""API Admin dự báo `/api/v1/admin/forecast/*` (backend_design 8.5, 8.7, 11.8, A6).

Mọi tài khoản đăng nhập (admin, operator) xem, chạy ngay, tái hiện và thử CSV (P7); chạy tay có audit.
"""

from datetime import datetime, timedelta
from typing import Annotated, Literal

import anyio
from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core import params, timeutil, uploads
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.audit import service as audit
from app.modules.auth.deps import CurrentActor, lang_of
from app.modules.forecast import admin
from app.modules.forecast.admin import ForecastAdminError
from app.modules.forecast.models import ForecastRun

router = APIRouter(prefix="/admin/forecast", tags=["admin"])

Page = Annotated[int, Query(ge=1)]
From = Annotated[datetime | None, Query(alias="from")]
Status = Literal["running", "ok", "insufficient_history", "no_data", "error"]
IssueKind = Literal["on_time", "late", "catchup", "manual"]
ACCURACY_DEFAULT = timedelta(days=7)
ACCURACY_MAX = timedelta(days=366)
COMPARE_DEFAULT = timedelta(days=7)
COMPARE_MAX = timedelta(days=31)
_csv_slot = anyio.Semaphore(1)  # tính trên CSV nặng CPU: mỗi tiến trình một yêu cầu cùng lúc


def _error(request: Request, exc: ForecastAdminError) -> AppError:
    return AppError(exc.code, exc.status, t(f"errors.{exc.code}", lang_of(request), **exc.details), exc.details)


@router.get("/runs")
async def runs(
    _: CurrentActor,
    node_id: Annotated[int | None, Query(ge=1)] = None,
    status: Status | None = None,
    issue_kind: IssueKind | None = None,
    from_: From = None,
    to: datetime | None = None,
    latest: bool = False,
    page: Page = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict:
    """Lịch sử lần chạy (lọc theo node, trạng thái, loại, giờ đầu vào). `latest=true`: bảng trạng thái từng trạm
    đang dự báo theo lần chạy mới nhất (thành công, hoặc thiếu dữ liệu kèm `eta_hours`)."""
    if latest:
        found = await run_in_transaction(admin.node_status)
        return {
            "items": [
                {"node_id": n.id, "station_code": n.station_code, "name": n.name, "is_simulated": n.is_simulated,
                 "run": run_out(r) if r else None}
                for n, r in found
            ]
        }  # fmt: skip
    start = timeutil.as_utc(from_) if from_ else None
    end = timeutil.as_utc(to) if to else None
    filters = {"node_id": node_id, "status": status, "issue_kind": issue_kind, "start": start, "end": end}
    items, total = await run_in_transaction(lambda s: admin.search_runs(s, page, page_size, **filters))
    return {"items": [run_out(r) for r in items], "page": page, "page_size": page_size, "total": total}


@router.get("/runs/{run_id}")
async def run_detail(run_id: Annotated[int, Path(ge=1)], _: CurrentActor, request: Request) -> dict:
    """Một lần chạy: các lần thử, đủ 24 mốc kèm thực tế (kể cả mốc đã qua), đầu vào đã dùng (90 ngày)."""
    try:
        d = await run_in_transaction(lambda s: admin.run_detail(s, run_id))
    except ForecastAdminError as exc:
        raise _error(request, exc) from None
    return {
        **run_out(d.run),
        "attempts": [
            {"attempt_no": a.attempt_no, "started_at": _t(a.started_at), "finished_at": _t(a.finished_at),
             "effective_now": _t(a.effective_now), "input_cutoff_at": _t(a.input_cutoff_at), "status": a.status,
             "reason": a.reason, "process_id": a.process_id}
            for a in d.attempts
        ],
        "forecasts": [
            {"horizon_h": f.horizon_h, "target_hour": _t(f.target_hour), "predicted_aqi": f.predicted_aqi,
             "persistence_aqi": f.persistence_aqi, "actual_aqi": f.actual_aqi, "actual_revision": f.actual_revision,
             "evaluated_at": _t(f.evaluated_at)}
            for f in d.forecasts
        ],
        "input": {"history_sha256": d.features_sha256, "history": d.history},
    }  # fmt: skip


@router.get("/runs/{run_id}/reproduce")
async def reproduce(run_id: Annotated[int, Path(ge=1)], _: CurrentActor, request: Request) -> dict:
    """Chạy lại từ `forecast_inputs` với đúng phiên bản model và so với kết quả đã lưu (8.5)."""
    try:
        return await admin.reproduce(run_id)
    except ForecastAdminError as exc:
        raise _error(request, exc) from None


class RunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_id: int | None = Field(None, ge=1)  # bỏ trống = mọi trạm đang dự báo


@router.post("/run")
async def run_now(body: RunIn, actor: CurrentActor, request: Request) -> dict:
    """Chạy ngay cho nhãn giờ mới nhất đã đóng (`trigger = manual`); mỗi node 1 lần/phút."""
    now = timeutil.now()
    try:
        hour, results = await admin.run_manual(body.node_id, now, actor.user.id)
    except ForecastAdminError as exc:
        raise _error(request, exc) from None
    if body.node_id is not None and results[0][1] == "rate_limited":
        raise AppError("RATE_LIMITED", 429, t("errors.RATE_LIMITED", lang_of(request)))
    items = [{"node_id": n.id, "station_code": n.station_code, "status": status} for n, status in results]
    await run_in_transaction(
        lambda s: audit.record(s, "forecast.run", user_id=actor.user.id, username=actor.user.username,
                               entity_type="node" if body.node_id else "forecast", entity_id=body.node_id,
                               changes={"input_hour": hour.isoformat(), "results": items}, ip=actor.ip)
    )  # fmt: skip
    return {"input_hour": _t(hour), "items": items}


@router.post("/predict-csv")
async def predict_csv(_: CurrentActor, request: Request) -> dict:
    """Upload CSV đúng schema `dataset.csv` (trường `file`, tùy chọn `t`): dự báo 24 mốc, **không lưu**."""
    lang = lang_of(request)
    if _csv_slot.value == 0:
        raise AppError("PREDICT_BUSY", 429, t("errors.PREDICT_BUSY", lang))
    async with _csv_slot:
        try:
            data, fields = await uploads.read_upload(request, "file", admin.CSV_MAX_BYTES)
        except uploads.UploadTooLarge:
            params = {"max_mb": admin.CSV_MAX_BYTES // (1024 * 1024)}
            raise AppError("FILE_TOO_LARGE", 413, t("errors.FILE_TOO_LARGE", lang, **params), params) from None
        except uploads.UploadInvalid as exc:
            reason = str(exc)
            raise AppError(
                "INVALID_CSV", 422, t("errors.INVALID_CSV", lang, reason=reason), {"reason": reason}
            ) from None
        try:
            t_param = timeutil.as_utc(datetime.fromisoformat(fields["t"])) if fields.get("t") else None
        except ValueError:
            reason = "t không đúng ISO 8601"
            raise AppError(
                "INVALID_CSV", 422, t("errors.INVALID_CSV", lang, reason=reason), {"reason": reason}
            ) from None
        try:
            bundle, input_time, preds = await admin.predict_csv(data, t_param)
        except ForecastAdminError as exc:
            raise _error(request, exc) from None
    return {
        "model_id": bundle.model_id, "dir_name": bundle.dir_name, "input_time": input_time.isoformat(),
        "items": [{"horizon_h": h, "target_time": (input_time + timedelta(hours=h)).isoformat(), "predicted_aqi": p}
                  for h, p in sorted(preds.items())],
    }  # fmt: skip


@router.get("/accuracy")
async def accuracy(
    _: CurrentActor,
    request: Request,
    group_by: Literal["horizon", "node", "day"] = "horizon",
    from_: From = None,
    to: datetime | None = None,
    node_id: Annotated[int | None, Query(ge=1)] = None,
    issue_kind: IssueKind | None = None,
    model_id: Annotated[int | None, Query(ge=1)] = None,
) -> dict:
    """MAE, RMSE, bias, n so với baseline persistence, gộp theo horizon / node / ngày (mặc định 7 ngày)."""
    start, end = params.time_range(lang_of(request), from_, to, ACCURACY_DEFAULT, ACCURACY_MAX)
    first, last = admin.day_range(start, end)
    found = await run_in_transaction(lambda s: admin.accuracy(s, group_by, first, last, node_id, issue_kind, model_id))
    return {
        "group_by": group_by, "from_day": first.isoformat(), "to_day": last.isoformat(),
        "items": [
            {group_by: r.key.isoformat() if group_by == "day" else r.key, "n": int(r.n), "mae": r.mae, "rmse": r.rmse,
             "bias": r.bias, "n_persistence": int(r.n_persistence), "persistence_mae": r.persistence_mae,
             "skill": None if not r.persistence_mae else 1 - r.mae / r.persistence_mae}
            for r in found
        ],
    }  # fmt: skip


@router.get("/compare")
async def compare(
    _: CurrentActor,
    request: Request,
    node_id: Annotated[int, Query(ge=1)],
    horizon: Annotated[int, Query(ge=1, le=72)],
    from_: From = None,
    to: datetime | None = None,
    issue_kind: IssueKind | None = None,
) -> dict:
    """Chuỗi dự báo so với thực tế của một trạm và một mốc, theo giờ đích (mặc định 7 ngày)."""
    start, end = params.time_range(lang_of(request), from_, to, COMPARE_DEFAULT, COMPARE_MAX)
    try:
        found = await run_in_transaction(lambda s: admin.compare(s, node_id, horizon, start, end, issue_kind))
    except ForecastAdminError as exc:
        raise _error(request, exc) from None
    return {
        "node_id": node_id, "horizon_h": horizon, "from": _t(start), "to": _t(end),
        "items": [
            {"target_hour": _t(r.target_hour), "input_hour": _t(r.input_hour), "predicted_aqi": r.predicted_aqi,
             "actual_aqi": r.actual_aqi, "persistence_aqi": r.persistence_aqi, "run_id": r.run_id,
             "issue_kind": r.issue_kind}
            for r in found
        ],
    }  # fmt: skip


def run_out(r: ForecastRun) -> dict:
    """Một lần chạy (không kèm mốc dự báo)."""
    return {
        "id": r.id, "node_id": r.node_id, "model_id": r.model_id, "trigger": r.trigger, "issue_kind": r.issue_kind,
        "triggered_by": r.triggered_by, "input_hour": _t(r.input_hour), "scheduled_for": _t(r.scheduled_for),
        "input_cutoff_at": _t(r.input_cutoff_at), "input_convention": r.input_convention,
        "input_t_samples": r.input_t_samples, "input_t_coverage": r.input_t_coverage,
        "input_t_revision": r.input_t_revision, "started_at": _t(r.started_at), "issued_at": _t(r.issued_at),
        "status": r.status, "reason": r.reason, "missing_hours": r.missing_hours, "eta_hours": r.eta_hours,
        "attempt_count": r.attempt_count, "next_attempt_at": _t(r.next_attempt_at), "duration_ms": r.duration_ms,
    }  # fmt: skip


def _t(value):
    return timeutil.iso_local(value) if value else None
