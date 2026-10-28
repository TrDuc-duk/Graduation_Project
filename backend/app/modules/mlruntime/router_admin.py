"""API Admin quản lý model `/api/v1/admin/models` (backend_design 8.1, 11.8, A6).

Mọi tài khoản đăng nhập xem được; chỉ `admin` quét thư mục và kích hoạt phiên bản (P7). Thao tác ghi có audit.
"""

from typing import Annotated

from fastapi import APIRouter, Path, Request

from app.core import timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.audit import service as audit
from app.modules.auth.deps import AdminOnly, CurrentActor, lang_of
from app.modules.mlruntime import service
from app.modules.mlruntime.models import MlModel
from app.modules.mlruntime.registry import BundleInvalid, ModelNotFound, registry

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/models")
async def list_models(_: CurrentActor) -> dict:
    """Các phiên bản model kèm metric lúc train theo horizon, phiên bản thư viện, SHA; SHA tiến trình này đang nạp."""
    models = await run_in_transaction(service.list_models)
    return {"items": [model_out(m) for m in models], "loaded_sha256": registry.loaded_sha()}


@router.post("/models/rescan")
async def rescan(actor: AdminOnly) -> dict:
    """Quét lại MODEL_DIR: đăng ký thư mục mới, đánh dấu bản bị sửa/mất, nạp lại bản active (chỉ admin)."""
    report = await registry.rescan()
    summary = {"models": {m.dir_name: m.status for m in report.models}, "errors": report.errors}
    await run_in_transaction(
        lambda s: audit.record(s, "model.rescan", user_id=actor.user.id, username=actor.user.username,
                               entity_type="ml_model", entity_id=None, changes=summary, ip=actor.ip)
    )  # fmt: skip
    return {"items": [model_out(m) for m in report.models], "errors": report.errors,
            "loaded_sha256": registry.loaded_sha()}  # fmt: skip


@router.post("/models/{model_id}/activate")
async def activate(model_id: Annotated[int, Path(ge=1)], actor: AdminOnly, request: Request) -> dict:
    """Kích hoạt một phiên bản `available` (chỉ admin); mọi tiến trình nạp lại qua NOTIFY `model_changed`."""

    async def log(session, model: MlModel, previous: int | None) -> None:
        await audit.record(session, "model.activate", user_id=actor.user.id, username=actor.user.username,
                           entity_type="ml_model", entity_id=model.id,
                           changes={"active": {"old": previous, "new": model.id}, "dir_name": model.dir_name},
                           ip=actor.ip)  # fmt: skip

    lang = lang_of(request)
    try:
        await registry.activate(model_id, actor.user.id, on_activate=log)
    except ModelNotFound:
        raise AppError("MODEL_NOT_FOUND", 404, t("errors.MODEL_NOT_FOUND", lang)) from None
    except BundleInvalid:
        raise AppError("MODEL_NOT_AVAILABLE", 409, t("errors.MODEL_NOT_AVAILABLE", lang)) from None
    models = await run_in_transaction(service.list_models)
    return {"items": [model_out(m) for m in models], "loaded_sha256": registry.loaded_sha()}


def model_out(m: MlModel) -> dict:
    """Một phiên bản model cho trang AI/Dự báo."""
    return {
        "id": m.id, "dir_name": m.dir_name, "model_version": m.model_version, "algorithm": m.algorithm,
        "nan_policy": m.nan_policy, "horizons": m.horizons, "required_history_hours": m.required_history_hours,
        "feature_count": m.feature_count, "bundle_sha256": m.bundle_sha256, "dataset_sha256": m.dataset_sha256,
        "library_versions": m.library_versions, "metrics": m.summary, "status": m.status,
        "status_reason": m.status_reason, "is_active": m.is_active,
        "activated_at": timeutil.iso_local(m.activated_at) if m.activated_at else None,
        "last_loaded_at": timeutil.iso_local(m.last_loaded_at) if m.last_loaded_at else None,
    }  # fmt: skip
