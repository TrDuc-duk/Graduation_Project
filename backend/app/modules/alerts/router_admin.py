"""API Admin cảnh báo `/api/v1/admin/alerts*`, `/api/v1/admin/alert-rules*` (backend_design 11.8, A4).

Xem, xác nhận, đóng tay: admin và operator (xử lý cảnh báo là việc vận hành, P7). Thêm/sửa/xóa quy tắc: chỉ admin.
Mọi thao tác ghi có audit.
"""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core import timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.alerts import repository, service
from app.modules.alerts.models import Alert, AlertEvent, AlertRule
from app.modules.alerts.service import AlertError
from app.modules.audit import service as audit
from app.modules.auth.deps import AdminOnly, CurrentActor, lang_of
from app.modules.devices import service as devices
from app.modules.notify import service as notify

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=200)]
From = Annotated[datetime | None, Query(alias="from")]
Severity = Literal["info", "warning", "critical"]


@router.get("/alerts")
async def list_alerts(
    _: CurrentActor,
    status: Literal["active", "open", "acknowledged", "resolved"] | None = None,
    severity: Severity | None = None,
    kind: Annotated[str | None, Query(max_length=30)] = None,
    node_id: Annotated[int | None, Query(ge=1)] = None,
    gateway_id: Annotated[str | None, Query(max_length=15)] = None,
    from_: From = None,
    to: datetime | None = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> dict:
    """Danh sách cảnh báo (chưa đóng trước, mới trước). `status=active` = mọi cảnh báo chưa đóng."""
    filters = {
        "status": status,
        "severity": severity,
        "kind": kind,
        "node_id": node_id,
        "gateway_id": gateway_id,
        "from": timeutil.as_utc(from_) if from_ else None,
        "to": timeutil.as_utc(to) if to else None,
    }
    rows, total = await run_in_transaction(
        lambda s: repository.search_alerts(s, filters, (page - 1) * page_size, page_size)
    )
    counts = await run_in_transaction(repository.open_counts)
    return {"items": [_row_out(r) for r in rows], "page": page, "page_size": page_size, "total": total,
            "open_by_severity": counts}  # fmt: skip


@router.get("/alerts/{alert_id}")
async def get_alert(alert_id: Annotated[int, Path(ge=1)], _: CurrentActor, request: Request) -> dict:
    """Chi tiết: cảnh báo, lịch sử `alert_events` (kể cả sự cố muộn gắn với nó), trạng thái gửi Telegram."""

    async def work(s):
        alert = await repository.get_alert(s, alert_id)
        if alert is None:
            return None
        evs = await repository.events_of(s, alert.id)
        sent = await notify.for_events(s, [e.id for e in evs])
        rule = await repository.get_rule(s, alert.rule_id) if alert.rule_id else None
        node = await devices.get_node(s, alert.node_id) if alert.node_id else None
        return alert, evs, sent, rule, node

    found = await run_in_transaction(work)
    if found is None:
        raise _error(request, "ALERT_NOT_FOUND", 404)
    alert, evs, sent, rule, node = found
    return {
        **_alert_out(alert),
        "rule_name": rule.name if rule else None,
        "station_code": node.station_code if node else None,
        "node_name": node.name if node else None,
        "events": [_event_out(e) for e in evs],
        "notifications": [{"id": n.id, "alert_event_id": n.alert_event_id, "channel": n.channel, "status": n.status,
                           "attempts": n.attempts, "last_error": n.last_error, "sent_at": _t(n.sent_at),
                           "created_at": _t(n.created_at)} for n in sent],
    }  # fmt: skip


class NoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(None, max_length=500)


@router.post("/alerts/{alert_id}/acknowledge")
async def acknowledge(
    alert_id: Annotated[int, Path(ge=1)], body: NoteIn, actor: CurrentActor, request: Request
) -> dict:
    """Xác nhận cảnh báo: vẫn theo dõi mức, tự đóng khi hết điều kiện."""
    return await _act(request, actor, alert_id, body.note, "alert.acknowledge", service.acknowledge)


@router.post("/alerts/{alert_id}/resolve")
async def resolve(alert_id: Annotated[int, Path(ge=1)], body: NoteIn, actor: CurrentActor, request: Request) -> dict:
    """Đóng thủ công cảnh báo không tự đóng được."""
    return await _act(request, actor, alert_id, body.note, "alert.resolve", service.resolve_manual)


async def _act(request: Request, actor, alert_id: int, note: str | None, action: str, fn) -> dict:
    """Xác nhận/đóng tay trong một transaction kèm audit."""
    now = timeutil.now()

    async def work(s):
        alert = await fn(s, alert_id, actor.user.id, note, now)
        await audit.record(s, action, user_id=actor.user.id, username=actor.user.username, entity_type="alert",
                           entity_id=alert.id, changes={"note": note} if note else None, ip=actor.ip)  # fmt: skip
        return _alert_out(alert)

    try:
        return await run_in_transaction(work)
    except AlertError as exc:
        raise _error(request, exc.code, exc.status) from None


# ---------- quy tắc ----------


class Level(BaseModel):
    model_config = ConfigDict(extra="forbid")
    severity: Severity
    threshold: float
    clear_threshold: float


class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    kind: Literal["threshold", "node_offline", "gateway_offline", "battery_low", "sensor_error", "forecast"]
    metric: Literal["aqi", "pm25", "pm10", "co2", "tvoc", "temperature", "humidity"] | None = None
    basis: Literal["sample", "hourly", "forecast"] | None = None
    operator: Literal[">", ">=", "<", "<="] | None = None
    levels: list[Level] = []
    severity: Severity | None = None
    node_id: int | None = Field(None, ge=1)
    enabled: bool = True


class RulePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(None, min_length=1, max_length=100)
    metric: Literal["aqi", "pm25", "pm10", "co2", "tvoc", "temperature", "humidity"] | None = None
    basis: Literal["sample", "hourly"] | None = None
    operator: Literal[">", ">=", "<", "<="] | None = None
    levels: list[Level] | None = None
    severity: Severity | None = None
    node_id: int | None = Field(None, ge=1)
    enabled: bool | None = None


@router.get("/alert-rules")
async def list_rules(_: CurrentActor) -> dict:
    """Mọi quy tắc (cả đang tắt)."""
    rules = await run_in_transaction(repository.all_rules)
    return {"items": [_rule_out(r) for r in rules]}


@router.post("/alert-rules", status_code=201)
async def create_rule(body: RuleIn, actor: AdminOnly, request: Request) -> dict:
    """Thêm quy tắc (chỉ admin). Quy tắc theo dự báo chưa hỗ trợ."""
    data = body.model_dump()
    data["levels"] = [lv.model_dump() for lv in body.levels]
    _check(request, data)

    async def work(s):
        await _check_node(s, request, data.get("node_id"))
        rule = AlertRule(**data)
        s.add(rule)
        await s.flush()
        await s.refresh(rule)
        await audit.record(s, "alert_rule.create", user_id=actor.user.id, username=actor.user.username,
                           entity_type="alert_rule", entity_id=rule.id, changes={"new": data}, ip=actor.ip)  # fmt: skip
        return _rule_out(rule)

    return await run_in_transaction(work)


@router.patch("/alert-rules/{rule_id}")
async def update_rule(rule_id: Annotated[int, Path(ge=1)], body: RulePatch, actor: AdminOnly, request: Request) -> dict:
    """Sửa quy tắc (chỉ admin, không đổi loại). Tắt quy tắc thì đóng các cảnh báo đang mở của nó."""
    patch = body.model_dump(exclude_unset=True)
    if "levels" in patch and patch["levels"] is not None:
        patch["levels"] = [lv.model_dump() for lv in body.levels]
    now = timeutil.now()

    async def work(s):
        rule = await repository.get_rule(s, rule_id, for_update=True)
        if rule is None:
            raise _error(request, "RULE_NOT_FOUND", 404)
        before = _rule_out(rule)
        merged = {**{k: before[k] for k in ("kind", "metric", "basis", "operator", "levels", "severity")}, **patch}
        _check(request, merged)
        await _check_node(s, request, patch.get("node_id"))
        for key, value in patch.items():
            setattr(rule, key, value)
        rule.updated_at = now
        closed = 0
        if patch.get("enabled") is False and before["enabled"]:
            closed = await service.close_rule_alerts(s, rule.id, now, "Quy tắc đã tắt")
        await s.flush()
        after = _rule_out(rule)
        changes = {k: {"old": before[k], "new": after[k]} for k in patch if before[k] != after[k]}
        await audit.record(
            s,
            "alert_rule.update",
            user_id=actor.user.id,
            username=actor.user.username,
            entity_type="alert_rule",
            entity_id=rule.id,
            changes={**changes, **({"closed_alerts": closed} if closed else {})},
            ip=actor.ip,
        )
        return after

    return await run_in_transaction(work)


@router.delete("/alert-rules/{rule_id}", status_code=204)
async def delete_rule(rule_id: Annotated[int, Path(ge=1)], actor: AdminOnly, request: Request) -> None:
    """Xóa quy tắc (chỉ admin): đóng cảnh báo đang mở của nó; lịch sử cảnh báo giữ lại (rule_id = NULL)."""
    now = timeutil.now()

    async def work(s):
        rule = await repository.get_rule(s, rule_id, for_update=True)
        if rule is None:
            raise _error(request, "RULE_NOT_FOUND", 404)
        before = _rule_out(rule)
        closed = await service.close_rule_alerts(s, rule.id, now, "Quy tắc đã xóa")
        await s.delete(rule)
        await audit.record(s, "alert_rule.delete", user_id=actor.user.id, username=actor.user.username,
                           entity_type="alert_rule", entity_id=rule_id,
                           changes={"old": before, "closed_alerts": closed}, ip=actor.ip)  # fmt: skip

    await run_in_transaction(work)


# ---------- dạng trả về ----------


def _check(request: Request, data: dict) -> None:
    """Quy tắc sai → 422 INVALID_RULE kèm lý do."""
    if (reason := service.check_rule(data)) is not None:
        raise AppError(
            "INVALID_RULE", 422, t("errors.INVALID_RULE", lang_of(request), reason=reason), {"reason": reason}
        )


async def _check_node(s, request: Request, node_id: int | None) -> None:
    """Quy tắc riêng cho một node: node phải tồn tại."""
    if node_id is not None and await devices.get_node(s, node_id) is None:
        raise _error(request, "NODE_NOT_FOUND", 404)


def _error(request: Request, code: str, status: int) -> AppError:
    return AppError(code, status, t(f"errors.{code}", lang_of(request)))


def _t(value):
    return timeutil.iso_local(value) if value else None


def _alert_out(a: Alert) -> dict:
    return {
        "id": a.id, "rule_id": a.rule_id, "kind": a.kind, "severity": a.severity, "peak_severity": a.peak_severity,
        "subject_type": a.subject_type, "node_id": a.node_id, "gateway_id": a.gateway_id, "metric": a.metric,
        "first_value": a.first_value, "peak_value": a.peak_value, "last_value": a.last_value, "status": a.status,
        "message": a.message, "opened_at": _t(a.opened_at), "last_triggered_at": _t(a.last_triggered_at),
        "trigger_count": a.trigger_count, "acknowledged_at": _t(a.acknowledged_at), "resolved_at": _t(a.resolved_at),
        "resolution": a.resolution, "note": a.note,
    }  # fmt: skip


def _row_out(r) -> dict:
    """Một dòng danh sách (kèm tên quy tắc, trạm/Gateway)."""
    return {
        "id": r.id, "rule_id": r.rule_id, "rule_name": r.rule_name, "kind": r.kind, "severity": r.severity,
        "peak_severity": r.peak_severity, "subject_type": r.subject_type, "node_id": r.node_id,
        "station_code": r.station_code, "node_name": r.node_name, "gateway_id": r.gateway_id,
        "gateway_name": r.gateway_name, "metric": r.metric, "peak_value": r.peak_value, "last_value": r.last_value,
        "status": r.status, "message": r.message, "opened_at": _t(r.opened_at),
        "last_triggered_at": _t(r.last_triggered_at), "trigger_count": r.trigger_count,
        "acknowledged_at": _t(r.acknowledged_at), "resolved_at": _t(r.resolved_at), "resolution": r.resolution,
    }  # fmt: skip


def _event_out(e: AlertEvent) -> dict:
    return {"id": e.id, "event": e.event, "severity": e.severity, "value": e.value, "occurred_at": _t(e.occurred_at),
            "recorded_at": _t(e.recorded_at), "details": e.details}  # fmt: skip


def _rule_out(r: AlertRule) -> dict:
    return {"id": r.id, "name": r.name, "kind": r.kind, "metric": r.metric, "basis": r.basis, "operator": r.operator,
            "levels": r.levels, "severity": r.severity, "node_id": r.node_id, "enabled": r.enabled,
            "updated_at": _t(r.updated_at)}  # fmt: skip
