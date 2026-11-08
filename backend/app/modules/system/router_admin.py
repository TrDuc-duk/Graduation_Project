"""API Admin hệ thống `/api/v1/admin/system/*` và `/api/v1/admin/overview` (backend_design 11.8, A2, A8).

Mọi tài khoản đăng nhập xem được; chạy lại outbox (thao tác ghi) chỉ `admin` và có audit. Không trả traceback,
URL DB hay secret: lỗi job/outbox chỉ là thông điệp đã lưu.
"""

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core import outbox, scheduler, security_events, settings_store, timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.audit import service as audit
from app.modules.auth.deps import AdminOnly, CurrentActor, lang_of
from app.modules.notify import service as notify
from app.modules.notify.telegram import TelegramError
from app.modules.pipeline import service as pipeline
from app.modules.system import service, settings

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=200)]


@router.get("/overview")
async def overview(_: CurrentActor) -> dict:
    """Chỉ số chính (thiết bị, ingest và độ phủ 24 giờ, dự báo, sức khỏe) và danh sách việc cần làm."""
    data = await run_in_transaction(lambda s: service.overview(s, timeutil.now()))
    data["forecast"]["latest_input_hour"] = _t(data["forecast"]["latest_input_hour"])
    return data


@router.get("/system/health")
async def health(_: CurrentActor) -> dict:
    """DB, extension, model, scheduler/job, độ trễ outbox, dung lượng ổ và từng bảng (cảnh báo 70 %/85 %)."""
    data = await run_in_transaction(service.health)
    for job in data["scheduler"]["jobs"]:
        job["finished_at"], job["last_ok_at"] = _t(job["finished_at"]), _t(job["last_ok_at"])
    return data


@router.get("/system/jobs")
async def jobs(
    _: CurrentActor,
    job: Annotated[str | None, Query(max_length=50)] = None,
    status: Literal["running", "ok", "error", "skipped"] | None = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    """Lịch sử `job_runs` và job nén/retention của TimescaleDB."""

    async def work(s):
        items, total = await scheduler.search_runs(s, job, status, (page - 1) * page_size, page_size)
        return items, total, await scheduler.timescale_jobs(s)

    items, total, ts_jobs = await run_in_transaction(work)
    return {
        "items": [{"id": r.id, "job": r.job, "process_id": r.process_id, "started_at": _t(r.started_at),
                   "finished_at": _t(r.finished_at), "status": r.status, "stats": r.stats, "error": r.error}
                  for r in items],
        "page": page, "page_size": page_size, "total": total,
        "timescale": [{"job_id": r.job_id, "application_name": r.application_name, "hypertable": r.hypertable_name,
                       "last_run_status": r.last_run_status, "last_run_started_at": _t(r.last_run_started_at),
                       "next_start": _t(r.next_start), "total_runs": r.total_runs, "total_failures": r.total_failures}
                      for r in ts_jobs],
    }  # fmt: skip


@router.get("/system/security-events")
async def list_security_events(
    _: CurrentActor,
    kind: Annotated[str | None, Query(max_length=50)] = None,
    severity: Literal["info", "warning", "critical"] | None = None,
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: datetime | None = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    """Sự kiện bảo mật (đăng nhập sai, khóa, dùng lại refresh, thiết bị lạ, sai khóa Gateway...)."""
    start = timeutil.as_utc(from_) if from_ else None
    end = timeutil.as_utc(to) if to else None
    items, total = await run_in_transaction(
        lambda s: security_events.search(s, kind, severity, start, end, (page - 1) * page_size, page_size)
    )
    return {
        "items": [{"id": r.id, "occurred_at": _t(r.occurred_at), "kind": r.kind, "severity": r.severity,
                   "source_ip": str(r.source_ip) if r.source_ip else None, "gateway_id": r.gateway_id,
                   "node_id": r.node_id, "user_id": r.user_id, "details": r.details} for r in items],
        "page": page, "page_size": page_size, "total": total,
    }  # fmt: skip


@router.get("/system/pipeline")
async def pipeline_progress(_: CurrentActor) -> dict:
    """Tiến độ đường ống giờ: giờ mới nhất, các giờ chưa xong hoặc bước lỗi (7.1)."""
    data = await run_in_transaction(pipeline.progress)
    return {
        "latest_hour": _t(data["latest_hour"]), "steps": data["steps"],
        "pending": [{k: _t(v) if isinstance(v, datetime) else v for k, v in row.items()} for row in data["pending"]],
    }  # fmt: skip


@router.get("/system/outbox")
async def list_outbox(
    _: CurrentActor,
    status: Literal["pending", "done", "failed"] | None = "failed",
    kind: Annotated[str | None, Query(max_length=50)] = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    """Sự kiện outbox (mặc định các sự kiện lỗi hết lượt thử) kèm lỗi cuối."""
    items, total = await run_in_transaction(lambda s: outbox.search(s, status, kind, (page - 1) * page_size, page_size))
    return {"items": [outbox_out(r) for r in items], "page": page, "page_size": page_size, "total": total}


@router.post("/system/outbox/{event_id}/retry")
async def retry_outbox(event_id: Annotated[int, Path(ge=1)], actor: AdminOnly, request: Request) -> dict:
    """Chạy lại một sự kiện `failed` (chỉ admin): về `pending`, dispatcher xử lý theo thứ tự partition."""

    async def work(s):
        if not await outbox.retry(s, event_id):
            return False
        await audit.record(s, "outbox.retry", user_id=actor.user.id, username=actor.user.username,
                           entity_type="outbox_event", entity_id=event_id, ip=actor.ip)  # fmt: skip
        return True

    if not await run_in_transaction(work):
        raise AppError("OUTBOX_NOT_FAILED", 409, t("errors.OUTBOX_NOT_FAILED", lang_of(request)))
    return {"ok": True}


def outbox_out(r) -> dict:
    return {
        "id": r.id, "created_at": _t(r.created_at), "kind": r.kind, "partition_key": r.partition_key,
        "payload": r.payload, "available_at": _t(r.available_at), "attempts": r.attempts, "status": r.status,
        "processed_at": _t(r.processed_at), "last_error": r.last_error,
    }  # fmt: skip


@router.post("/system/notify-test")
async def notify_test(actor: AdminOnly, request: Request) -> dict:
    """Gửi ngay một tin thử tới nhóm Telegram (chỉ admin); kênh tắt hoặc Telegram lỗi → 502 NOTIFY_FAILED kèm lý do."""
    message = f"[THỬ] Tin thử từ hệ thống giám sát AQI, gửi bởi {actor.user.username} lúc {_t(timeutil.now())}."
    try:
        await notify.send_test(message)
        ok, reason = True, None
    except TelegramError as exc:
        ok, reason = False, str(exc)
    await run_in_transaction(
        lambda s: audit.record(s, "system.notify_test", user_id=actor.user.id, username=actor.user.username,
                               entity_type="notification", entity_id=None, changes={"ok": ok, "reason": reason},
                               ip=actor.ip)
    )  # fmt: skip
    if not ok:
        raise AppError("NOTIFY_FAILED", 502, t("errors.NOTIFY_FAILED", lang_of(request), reason=reason),
                       {"reason": reason})  # fmt: skip
    return {"ok": True}


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    values: dict[str, Any] = Field(min_length=1)


@router.get("/settings")
async def get_settings_(_: AdminOnly) -> dict:
    """Mọi khóa `app_settings` với giá trị hiện hành, mặc định, nhóm, ràng buộc (chỉ admin, P7)."""
    items = await run_in_transaction(settings.list_settings)
    for item in items:
        item["updated_at"] = _t(item["updated_at"])
    return {"items": items}


@router.patch("/settings")
async def patch_settings(body: SettingsIn, actor: AdminOnly, request: Request) -> dict:
    """Sửa nhiều khóa một lần (chỉ admin). Một khóa sai → 422 INVALID_SETTINGS kèm lỗi từng khóa, không ghi gì."""

    async def work(s):
        current = await settings.lock_current(s)
        errors = await settings.validate(s, body.values, current)
        if errors:
            raise AppError("INVALID_SETTINGS", 422, t("errors.INVALID_SETTINGS", lang_of(request)), {"fields": errors})
        changes = await settings.save(s, body.values, actor.user.id, current)
        if changes:
            await audit.record(s, "settings.update", user_id=actor.user.id, username=actor.user.username,
                               entity_type="app_settings", entity_id=None, changes=changes, ip=actor.ip)  # fmt: skip
        return changes

    changes = await run_in_transaction(work)
    settings_store.clear_cache()  # tiến trình này đọc giá trị mới ngay; tiến trình khác làm mới sau ≤ 30 giây
    items = await run_in_transaction(settings.list_settings)
    for item in items:
        item["updated_at"] = _t(item["updated_at"])
    return {"changed": sorted(changes), "items": items}


def _t(value):
    return timeutil.iso_local(value) if value else None
