"""Nghiệp vụ Admin của dự báo (backend_design 8.5, 8.7, 11.8, A6): lịch sử chạy, chạy tay, tái hiện, dự báo từ
CSV, độ chính xác và so sánh với thực tế.
"""

import io
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import anyio
import pandas as pd
from sqlalchemy.ext.asyncio import AsyncSession
from src.data_loading import load_raw_dataset

from app.core import ratelimit
from app.core.db import run_in_transaction
from app.core.timeutil import to_local
from app.modules.devices import service as devices
from app.modules.forecast import repository
from app.modules.forecast.inputs import history_frame, local_naive, rows_from_records, sha256_json
from app.modules.forecast.models import ForecastRun
from app.modules.forecast.service import PUBLISHED_KINDS, run_node
from app.modules.hourly import service as hourly
from app.modules.mlruntime import adapter
from app.modules.mlruntime import service as mlruntime
from app.modules.mlruntime.registry import BundleInvalid, LoadedBundle, ModelNotFound, registry

REPRODUCE_TOLERANCE = 1e-9  # cùng model, cùng feature → cùng số (chỉ lệch do làm tròn số thực)
CSV_MAX_BYTES = 5 * 1024 * 1024
CSV_MAX_ROWS = 20_000
MANUAL_PER_MINUTE = 1  # chạy tay tối đa 1 lần/phút/node (8.7)


class ForecastAdminError(Exception):
    """Lỗi nghiệp vụ có mã ổn định cho API; `status` là mã HTTP."""

    def __init__(self, code: str, status: int, /, **details: object):
        super().__init__(code)
        self.code, self.status, self.details = code, status, details


# ---------- lịch sử chạy ----------


async def search_runs(session: AsyncSession, page: int, page_size: int, **filters) -> tuple[list[ForecastRun], int]:
    """Lịch sử lần chạy có lọc (node_id, status, issue_kind, start, end), mới → cũ."""
    return await repository.search_runs(session, offset=(page - 1) * page_size, limit=page_size, **filters)


async def node_status(session: AsyncSession) -> list[tuple]:
    """Bảng trạng thái A6: mỗi node đang dự báo kèm lần chạy mới nhất (None nếu chưa chạy lần nào)."""
    nodes = await devices.forecast_nodes(session)
    latest = await repository.latest_runs(session, [n.id for n in nodes])
    return [(n, latest.get(n.id)) for n in nodes]


@dataclass(frozen=True)
class RunDetail:
    run: ForecastRun
    attempts: list
    forecasts: list
    features_sha256: str | None
    history: list | None  # còn trong 90 ngày (forecast_input_history)


async def run_detail(session: AsyncSession, run_id: int) -> RunDetail:
    """Một lần chạy: các lần thử, đủ 24 mốc (kể cả mốc đã qua, kèm thực tế), đầu vào đã dùng."""
    run = await repository.get_run(session, run_id)
    if run is None:
        raise ForecastAdminError("RUN_NOT_FOUND", 404)
    inp = await repository.input_of(session, run_id)
    hist = await repository.input_history_of(session, run_id)
    return RunDetail(
        run, await repository.attempts_of(session, run_id), await repository.forecasts_of(session, run_id),
        inp.history_sha256 if inp else None, hist.history if hist else None,
    )  # fmt: skip


# ---------- chạy tay ----------


async def run_manual(node_id: int | None, now: datetime, user_id: int) -> tuple[datetime, list[tuple]]:
    """Chạy ngay cho nhãn giờ mới nhất đã đóng, `trigger = manual` (8.7); bỏ `node_id` thì chạy mọi node đang dự
    báo. Mỗi node tối đa 1 lần/phút; node bị giới hạn trả trạng thái `rate_limited`. Trả (t, [(node, trạng thái)])."""
    if registry.current() is None:
        raise ForecastAdminError("MODEL_NOT_LOADED", 503)
    if node_id is not None:
        node = await run_in_transaction(lambda s: devices.get_node(s, node_id))
        if node is None:
            raise ForecastAdminError("NODE_NOT_FOUND", 404)
        if node.status != "active":
            raise ForecastAdminError("NODE_NOT_ACTIVE", 409, status=node.status)
        nodes = [node]
    else:
        nodes = await run_in_transaction(devices.forecast_nodes)
    t = await hourly.latest_closable_hour(now)
    out = []
    for node in nodes:
        if not await ratelimit.hit(f"forecast-run:{node.id}", MANUAL_PER_MINUTE):
            out.append((node, "rate_limited"))
            continue
        out.append((node, await run_node(node.id, t, now, trigger="manual", user_id=user_id)))
    return t, out


# ---------- tái hiện (8.5) ----------


async def reproduce(run_id: int) -> dict:
    """Chạy lại model đúng phiên bản `model_id` trên `forecast_inputs.features` và so với `predicted_aqi` đã lưu.
    Còn `forecast_input_history` (90 ngày) thì dựng lại feature từ đầu và so cả feature lẫn SHA của lịch sử."""

    async def load(s: AsyncSession):
        run = await repository.get_run(s, run_id)
        if run is None:
            raise ForecastAdminError("RUN_NOT_FOUND", 404)
        inp = await repository.input_of(s, run_id)
        if run.status != "ok" or inp is None:
            raise ForecastAdminError("RUN_NOT_REPRODUCIBLE", 409)
        attempt = next((a for a in await repository.attempts_of(s, run_id) if a.status == "ok"), None)
        hist = await repository.input_history_of(s, run_id)
        return run, inp, attempt, hist, await repository.forecasts_of(s, run_id)

    run, inp, attempt, hist, stored = await run_in_transaction(load)
    try:
        bundle = await registry.load(run.model_id)
    except (ModelNotFound, BundleInvalid) as exc:
        raise ForecastAdminError("MODEL_NOT_AVAILABLE", 409, reason=str(exc)) from None
    preds = await anyio.to_thread.run_sync(adapter.predict_from_features, bundle, list(inp.features))
    horizons = [
        {"horizon_h": f.horizon_h, "stored": f.predicted_aqi, "reproduced": preds.get(f.horizon_h),
         "diff": None if f.horizon_h not in preds else abs(preds[f.horizon_h] - f.predicted_aqi)}
        for f in stored
    ]  # fmt: skip
    diffs = [h["diff"] for h in horizons if h["diff"] is not None]
    meta = next(iter(bundle.metas.values()))
    out = {
        "run_id": run.id, "model_id": run.model_id, "dir_name": bundle.dir_name,
        "feature_columns_match": sha256_json(meta["feature_columns"]) == inp.feature_columns_sha256,
        "max_abs_diff": max(diffs, default=None),
        "match": len(diffs) == len(stored) and all(d <= REPRODUCE_TOLERANCE for d in diffs),
        "horizons": horizons, "history": None,
    }  # fmt: skip
    if hist is not None and attempt is not None:
        out["history"] = await anyio.to_thread.run_sync(_rebuild, bundle, run, attempt.effective_now, hist.history,
                                                        list(inp.features), inp.history_sha256)  # fmt: skip
    return out


def _rebuild(
    bundle: LoadedBundle, run: ForecastRun, effective_now: datetime, records: list, features: list, history_sha: str
) -> dict:
    """Dựng lại feature từ các dòng giờ đã lưu (cùng `effective_now` của lần thử thành công) rồi so với feature đã
    dùng; NaN coi như bằng nhau."""
    meta = next(iter(bundle.metas.values()))
    frame = history_frame(rows_from_records(records), run.input_hour)
    row = adapter.build_features(frame, meta, local_naive(run.input_hour), local_naive(effective_now))
    rebuilt = [float(v) for v in row[meta["feature_columns"]].iloc[0].tolist()]
    diffs = [0.0 if (math.isnan(a) and math.isnan(b)) else abs(a - b) for a, b in zip(rebuilt, features, strict=True)]
    return {"sha256_match": sha256_json(records) == history_sha, "features_max_abs_diff": max(diffs, default=0.0),
            "features_match": all(d <= REPRODUCE_TOLERANCE for d in diffs)}  # fmt: skip


# ---------- dự báo từ CSV (8.7) ----------


async def predict_csv(data: bytes, t: datetime | None) -> tuple[LoadedBundle, pd.Timestamp, dict[int, float]]:
    """Dự báo 24 mốc từ CSV đúng schema `dataset.csv`, **không lưu** — để đối chiếu với `python -m src.predict`.

    Dùng bộ model tiến trình đang nạp; bộ đó khác bản active trong DB (đang đồng bộ) → MODEL_SYNCING.
    """
    bundle = registry.current()
    if bundle is None:
        raise ForecastAdminError("MODEL_NOT_LOADED", 503)
    if await run_in_transaction(mlruntime.active_sha) != bundle.bundle_sha256:
        raise ForecastAdminError("MODEL_SYNCING", 503)
    history = await anyio.to_thread.run_sync(_parse_csv, data)
    t_local = None if t is None else local_naive(t)
    try:
        input_time, preds = await anyio.to_thread.run_sync(adapter.predict_offline, bundle, history, t_local)
    except adapter.InferenceDataError as exc:
        raise ForecastAdminError("INSUFFICIENT_HISTORY", 422, reason=str(exc)[:300]) from None
    return bundle, input_time, preds


def _parse_csv(data: bytes) -> pd.DataFrame:
    """Đọc CSV bằng đúng hàm đọc dữ liệu của ML (`load_raw_dataset`): cột, kiểu, schema."""
    if data.count(b"\n") > CSV_MAX_ROWS + 1:
        raise ForecastAdminError("INVALID_CSV", 422, reason=f"quá {CSV_MAX_ROWS} dòng")
    try:
        history = load_raw_dataset(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001 — mọi lỗi đọc/kiểm tra schema đều là CSV không hợp lệ
        raise ForecastAdminError("INVALID_CSV", 422, reason=str(exc)[:300]) from None
    if len(history) > CSV_MAX_ROWS:
        raise ForecastAdminError("INVALID_CSV", 422, reason=f"quá {CSV_MAX_ROWS} dòng")
    return history


# ---------- độ chính xác, so sánh ----------


async def accuracy(
    session: AsyncSession, group_by: str, start: date, end: date, node_id: int | None, issue_kind: str | None,
    model_id: int | None,
) -> list:  # fmt: skip
    """MAE, RMSE, bias, n so với persistence từ `forecast_accuracy_daily`. Không chọn node thì bỏ trạm mô phỏng
    (độ chính xác trạm thật không lẫn dữ liệu mô phỏng, P10)."""
    excluded = [] if node_id is not None else [n.id for n in await devices.list_nodes(session) if n.is_simulated]
    kinds = [issue_kind] if issue_kind else list(PUBLISHED_KINDS)
    return await repository.accuracy(session, group_by, start, end, node_id, excluded, kinds, model_id)


async def compare(
    session: AsyncSession, node_id: int, horizon: int, start: datetime, end: datetime, issue_kind: str | None
) -> list:
    """Chuỗi dự báo so với thực tế của một node, một mốc; mặc định các loại được công khai (on_time/late/manual)."""
    if await devices.get_node(session, node_id) is None:
        raise ForecastAdminError("NODE_NOT_FOUND", 404)
    kinds = [issue_kind] if issue_kind else list(PUBLISHED_KINDS)
    return await repository.compare(session, node_id, horizon, start, end, kinds)


def day_range(start: datetime, end: datetime) -> tuple[date, date]:
    """Khoảng ngày (giờ Việt Nam) cho `forecast_accuracy_daily` từ hai thời điểm."""
    return to_local(start).date(), to_local(end - timedelta(microseconds=1)).date()
