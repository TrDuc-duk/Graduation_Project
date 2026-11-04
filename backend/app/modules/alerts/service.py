"""Vòng đời cảnh báo (backend_design 9.1, R17, R26) và các nguồn đánh giá.

- Mỗi (quy tắc, đối tượng) có một dòng `alert_states` (mức hiện tại, cảnh báo đang mở, mốc đã xử lý), luôn khóa
  FOR UPDATE trước khi đổi trạng thái; `ux_alerts_active` chặn tạo trùng.
- Theo mẫu (outbox `measurements_ingested`) và theo giờ (bước 2 đường ống): dữ liệu mới hơn mốc thì đổi trạng thái
  và dời mốc; dữ liệu cũ hơn hoặc bằng mốc (đến muộn, chạy bù) chỉ ghi `late_exceedance` nếu vượt ngưỡng.
- Offline/pin/cảm biến (job `device_status`) đánh giá từ trạng thái hiện tại của thiết bị, không phụ thuộc thứ tự.
- Sự kiện `opened`, `escalated`, `resolved` tạo tin Telegram (`notify.enqueue`) trong cùng transaction.
- Phát NOTIFY `alert_opened`, `alert_updated`, `alert_resolved` cho kênh Admin.
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import events
from app.core.config import get_settings
from app.core.timeutil import to_local
from app.modules.alerts import repository
from app.modules.alerts.models import Alert, AlertEvent, AlertRule, AlertState
from app.modules.alerts.rules import (
    DEFAULT_RULES,
    HOURLY_COLUMNS,
    SAMPLE_COLUMNS,
    SENSOR_ERROR_STREAK,
    battery_level,
    next_level,
    rank,
    reached,
    validate_levels,
)
from app.modules.devices import service as devices
from app.modules.devices.models import Gateway, Node
from app.modules.hourly import service as hourly
from app.modules.notify import service as notify
from app.modules.telemetry import service as telemetry

DEVICE_KINDS = ("node_offline", "battery_low", "sensor_error")
NOTIFY_EVENTS = ("opened", "escalated", "resolved")
SUPPORTED_KINDS = ("threshold", "node_offline", "gateway_offline", "battery_low", "sensor_error")  # chưa có `forecast`

SEVERITY_LABEL = {"info": "THÔNG TIN", "warning": "CẢNH BÁO", "critical": "NGHIÊM TRỌNG"}
EVENT_LABEL = {"opened": "Mở cảnh báo", "escalated": "Nâng mức", "resolved": "Đã hết"}
METRIC_LABEL = {"aqi": "AQI", "pm25": "PM2.5", "pm10": "PM10", "co2": "CO₂", "tvoc": "TVOC",
                "temperature": "Nhiệt độ", "humidity": "Độ ẩm"}  # fmt: skip
METRIC_UNIT = {"aqi": "", "pm25": " µg/m³", "pm10": " µg/m³", "co2": " ppm", "tvoc": " ppb",
               "temperature": " °C", "humidity": " %"}  # fmt: skip
SENSOR_NAME = {"pms7003": "PMS7003 (bụi)", "aht10": "AHT10 (nhiệt độ, độ ẩm)", "ccs811": "CCS811 (eCO₂, TVOC)"}


class AlertError(Exception):
    """Lỗi nghiệp vụ trả cho API (mã lỗi + HTTP)."""

    def __init__(self, code: str, status: int, message: str = ""):
        super().__init__(code)
        self.code, self.status, self.message = code, status, message


@dataclass(frozen=True)
class Subject:
    """Đối tượng của cảnh báo (node hoặc Gateway) kèm thông tin để dựng nội dung tin."""

    type: str  # node | gateway
    id: int | str
    label: str  # "ST001 · Trạm Bách Khoa" / "GW_001 · Gateway C1"
    station_code: str | None
    is_public: bool
    simulated: bool

    @property
    def key(self) -> str:
        """`subject_key` như cột sinh của bảng alerts: 'node:42', 'gateway:GW_001'."""
        return f"{self.type}:{self.id}"


def node_subject(node: Node) -> Subject:
    """Đối tượng cảnh báo của một node (trạm)."""
    return Subject("node", node.id, f"{node.station_code} · {node.name}", node.station_code, node.is_public,
                   node.is_simulated)  # fmt: skip


def gateway_subject(gw: Gateway) -> Subject:
    """Đối tượng cảnh báo của một Gateway."""
    return Subject("gateway", gw.id, f"{gw.id} · {gw.name}", None, False, False)


# ---------- vòng đời (9.1) ----------


async def _step(
    session: AsyncSession,
    rule: AlertRule,
    subject: Subject,
    state: AlertState,
    new: str | None,
    value: float | None,
    occurred_at: datetime,
    detail: str,
) -> str | None:
    """Đổi trạng thái của (quy tắc, đối tượng) đã khóa sang mức `new`. Trả sự kiện đã ghi (hoặc None nếu chỉ cập nhật).
    Không đụng mốc đã xử lý (người gọi tự dời)."""
    alert = await repository.get_alert(session, state.current_alert_id) if state.current_alert_id else None
    current = state.level if alert is not None and alert.status != "resolved" else None
    if new == current:
        if alert is not None and new is not None and rule.kind == "threshold" and value is not None:
            _touch(alert, rule, value, occurred_at)
        return None
    if current is None:
        alert = Alert(
            rule_id=rule.id,
            kind=rule.kind,
            severity=new,
            peak_severity=new,
            subject_type=subject.type,
            node_id=subject.id if subject.type == "node" else None,
            gateway_id=subject.id if subject.type == "gateway" else None,
            metric=rule.metric,
            first_value=value,
            peak_value=value,
            last_value=value,
            message=_alert_message(rule, subject, detail),
            opened_at=occurred_at,
            last_triggered_at=occurred_at,
        )
        session.add(alert)
        await session.flush()
        await session.refresh(alert)  # cột mặc định phía DB (status, trigger_count, subject_key)
        event = "opened"
    elif new is None:
        alert.status, alert.resolved_at, alert.resolution = "resolved", occurred_at, "auto"
        alert.last_value = value if value is not None else alert.last_value
        event = "resolved"
    else:
        event = "escalated" if rank(new) > rank(current) else "deescalated"
        alert.severity = new
        alert.peak_severity = max(alert.peak_severity, new, key=rank)
        alert.message = _alert_message(rule, subject, detail)
        if value is not None:
            _touch(alert, rule, value, occurred_at)
    await _record(session, alert, rule, subject, event, new or current, value, occurred_at, detail)
    state.level = new
    state.current_alert_id = alert.id if new is not None else None
    return event


def _touch(alert: Alert, rule: AlertRule, value: float, at: datetime) -> None:
    """Vẫn ở mức hiện tại: cập nhật giá trị cuối, giá trị đỉnh (theo chiều của quy tắc), số lần lặp."""
    up = rule.operator in (None, ">", ">=")
    alert.last_value = value
    if alert.peak_value is None or (value > alert.peak_value if up else value < alert.peak_value):
        alert.peak_value = value
    alert.trigger_count += 1
    alert.last_triggered_at = max(alert.last_triggered_at, at)


async def _record(
    session: AsyncSession,
    alert: Alert,
    rule: AlertRule | None,
    subject: Subject,
    event: str,
    severity: str | None,
    value: float | None,
    occurred_at: datetime,
    detail: str,
    *,
    send: bool = True,
    details: dict | None = None,
) -> AlertEvent:
    """Ghi `alert_events`, tạo tin Telegram cho opened/escalated/resolved, phát NOTIFY cho kênh Admin."""
    ev = AlertEvent(alert_id=alert.id, rule_id=rule.id if rule else alert.rule_id, subject_key=subject.key, event=event,
                    severity=severity, value=value, occurred_at=occurred_at, details=details)  # fmt: skip
    session.add(ev)
    await session.flush()
    if send and event in NOTIFY_EVENTS:
        text = _telegram_text(event, severity or alert.severity, rule.name if rule else alert.kind, subject, detail)
        await notify.enqueue(session, ev.id, text, severity or alert.severity, simulated=subject.simulated)
    kind = {"opened": "alert_opened", "resolved": "alert_resolved"}.get(event, "alert_updated")
    ids = {"node_id": alert.node_id} if alert.node_id is not None else {"gateway_id": alert.gateway_id}
    await events.notify(
        session,
        kind,
        {
            "alert_id": alert.id,
            "event": event,
            "severity": alert.severity,
            "status": alert.status,
            "kind": alert.kind,
            "message": alert.message,
        },
        **ids,
    )
    return ev


async def _late(
    session: AsyncSession, rule: AlertRule, subject: Subject, severity: str, value: float, occurred_at: datetime
) -> None:
    """Sự cố phát hiện muộn (R17): chỉ ghi lịch sử, gắn với cảnh báo có khoảng thời gian trùng; không đổi trạng thái,
    không gửi Telegram."""
    alert_id = await repository.overlapping_alert(session, rule.id, subject.key, occurred_at)
    session.add(AlertEvent(alert_id=alert_id, rule_id=rule.id, subject_key=subject.key, event="late_exceedance",
                           severity=severity, value=value, occurred_at=occurred_at))  # fmt: skip


# ---------- theo mẫu (outbox measurements_ingested) ----------


async def evaluate_samples(session: AsyncSession, node_id: int, measurement_ids: list[int]) -> int:
    """Quy tắc ngưỡng `basis = sample` trên các số đo đáng tin mới nhận của node, theo (measured_at, id). Trả số mẫu
    đã dùng để đổi trạng thái."""
    node = await devices.get_node(session, node_id)
    if node is None or node.status != "active":
        return 0
    rules = [r for r in await repository.rules(session, ("threshold",), "sample") if r.node_id in (None, node.id)]
    samples = await telemetry.trusted_by_ids(session, node.id, measurement_ids) if rules else []
    if not samples:
        return 0
    subject, used = node_subject(node), 0
    for rule in rules:
        state = await repository.lock_state(session, rule.id, subject.key)
        column = SAMPLE_COLUMNS[rule.metric]
        for m in samples:
            value = getattr(m, column)
            if value is None:
                continue
            if (m.measured_at, m.id) > (state.watermark_at, state.watermark_id):
                level = next_level(rule.levels, rule.operator, _level(state), float(value))
                await _step(session, rule, subject, state, level, float(value), m.measured_at,
                            _value_detail(rule, value, m.measured_at, hourly=False))  # fmt: skip
                state.watermark_at, state.watermark_id = m.measured_at, m.id
                used += 1
            elif (sev := reached(rule.levels, rule.operator, float(value))) is not None:
                await _late(session, rule, subject, sev, float(value), m.measured_at)
    return used


async def close_node_offline(session: AsyncSession, node_id: int, now: datetime) -> None:
    """Có số đo đáng tin mới (node đã online lại): đóng cảnh báo mất kết nối của node ngay, không chờ job."""
    node = await devices.get_node(session, node_id)
    if node is None or node.status != "active" or node.connectivity != "online":
        return
    subject = node_subject(node)
    for rule in await repository.rules(session, ("node_offline",)):
        if rule.node_id in (None, node.id):
            state = await repository.lock_state(session, rule.id, subject.key)
            await _step(session, rule, subject, state, None, None, now, "Đã nhận dữ liệu trở lại")
            state.watermark_at = max(state.watermark_at, now)


# ---------- theo giờ (bước 2 đường ống) ----------


async def evaluate_hourly(session: AsyncSession, hour_end: datetime, *, catchup: bool) -> int:
    """Quy tắc ngưỡng `basis = hourly` trên giờ đã đóng `hour_end`. Giờ đóng mới nhất đổi trạng thái hiện tại;
    giờ cũ khi chạy bù (`catchup`) hoặc không mới hơn mốc chỉ ghi `late_exceedance` (7.1).
    Trả số cặp (quy tắc, node) đã xét."""
    rules = await repository.rules(session, ("threshold",), "hourly")
    rows = await hourly.closed_rows_at(session, hour_end) if rules else []
    checked = 0
    for row in rows:
        node = await devices.get_node(session, row.node_id)
        if node is None or node.status != "active":
            continue
        subject = node_subject(node)
        for rule in (r for r in rules if r.node_id in (None, node.id)):
            value = getattr(row, HOURLY_COLUMNS[rule.metric])
            if value is None:
                continue
            state = await repository.lock_state(session, rule.id, subject.key)
            if catchup or hour_end <= state.watermark_at:
                if (sev := reached(rule.levels, rule.operator, float(value))) is not None:
                    await _late(session, rule, subject, sev, float(value), hour_end)
            else:
                level = next_level(rule.levels, rule.operator, _level(state), float(value))
                await _step(session, rule, subject, state, level, float(value), hour_end,
                            _value_detail(rule, value, hour_end, hourly=True))  # fmt: skip
                state.watermark_at, state.watermark_id = hour_end, 0
            checked += 1
    return checked


# ---------- trạng thái thiết bị (job device_status) ----------


async def evaluate_node(session: AsyncSession, node_id: int, now: datetime) -> None:
    """Mất kết nối, pin yếu, cảm biến lỗi của một node active, theo trạng thái hiện tại."""
    node = await devices.get_node(session, node_id)
    if node is None or node.status != "active":
        return
    subject = node_subject(node)
    sensors = None
    for rule in await repository.rules(session, DEVICE_KINDS):
        if rule.node_id not in (None, node.id):
            continue
        state = await repository.lock_state(session, rule.id, subject.key)
        current = _level(state)
        if rule.kind == "node_offline":
            offline = node.connectivity == "offline"
            new, value = (rule.severity if offline else None), None
            detail = (f"Không nhận dữ liệu đáng tin từ {_time(node.last_seen_at)}" if offline
                      else "Đã nhận dữ liệu trở lại")  # fmt: skip
        elif rule.kind == "battery_low":
            external = node.power_source == "external"
            new = None if external else battery_level(current, rule.severity, node.battery_pct)
            value = None if external else node.battery_pct
            # Không đưa mức pin của thiết bị công khai vào tin (9.4)
            detail = "Pin dưới 20 %" if (subject.is_public or value is None) else f"Pin còn {value} %"
        else:
            if sensors is None:
                sensors = await devices.sensors_of(session, node.id)
            failing = [s.sensor for s in sensors if s.enabled and s.error_streak >= SENSOR_ERROR_STREAK]
            new, value = (rule.severity if failing else None), float(len(failing))
            detail = (
                ("Cảm biến lỗi: " + ", ".join(SENSOR_NAME.get(s, s) for s in failing))
                if failing
                else "Cảm biến hoạt động lại"
            )
        if new != current:
            await _step(session, rule, subject, state, new, value, now, detail)
            state.watermark_at = max(state.watermark_at, now)


async def evaluate_gateway(session: AsyncSession, gateway_id: str, now: datetime) -> None:
    """Gateway active mất kết nối (quá `gateway_offline_after_s` không có request nào)."""
    gw = await devices.get_gateway(session, gateway_id)
    if gw is None or gw.status != "active":
        return
    subject = gateway_subject(gw)
    for rule in await repository.rules(session, ("gateway_offline",)):
        state = await repository.lock_state(session, rule.id, subject.key)
        offline = gw.connectivity == "offline"
        new = rule.severity if offline else None
        if new != _level(state):
            detail = f"Không có request từ {_time(gw.last_seen_at)}" if offline else "Đã nhận request trở lại"
            await _step(session, rule, subject, state, new, None, now, detail)
            state.watermark_at = max(state.watermark_at, now)


async def resolve_inactive(session: AsyncSession, now: datetime) -> int:
    """Đóng cảnh báo của thiết bị không còn active (ngưng hoạt động, tạm dừng): cảnh báo chỉ áp dụng cho thiết bị
    active (9.1). Không gửi Telegram."""
    closed = 0
    for alert in await repository.open_alerts_of_inactive_subjects(session):
        await _close(session, alert, now, None, "Thiết bị không còn hoạt động", send=False)
        closed += 1
    return closed


async def open_counts(session: AsyncSession) -> dict[str, int]:
    """Số cảnh báo chưa đóng theo mức (tổng quan Admin)."""
    return await repository.open_counts(session)


# ---------- thao tác của Admin ----------


async def acknowledge(session: AsyncSession, alert_id: int, user_id: int, note: str | None, now: datetime) -> Alert:
    """Xác nhận: cảnh báo vẫn được theo dõi mức và tự đóng khi hết điều kiện. Đã đóng → 409."""
    alert = await repository.get_alert(session, alert_id, for_update=True)
    if alert is None:
        raise AlertError("ALERT_NOT_FOUND", 404)
    if alert.status == "resolved":
        raise AlertError("ALERT_RESOLVED", 409)
    if alert.status != "acknowledged":
        alert.status, alert.acknowledged_at, alert.acknowledged_by = "acknowledged", now, user_id
        await _record(
            session,
            alert,
            None,
            await _subject_of(session, alert),
            "acknowledged",
            alert.severity,
            None,
            now,
            "",
            details={"note": note} if note else None,
        )
    if note:
        alert.note = note
    return alert


async def resolve_manual(session: AsyncSession, alert_id: int, user_id: int, note: str | None, now: datetime) -> Alert:
    """Đóng thủ công khi điều kiện không tự hết được. Lần vượt ngưỡng sau mở cảnh báo mới. Đã đóng → 409."""
    alert = await repository.get_alert(session, alert_id, for_update=True)
    if alert is None:
        raise AlertError("ALERT_NOT_FOUND", 404)
    if alert.status == "resolved":
        raise AlertError("ALERT_RESOLVED", 409)
    await _close(session, alert, now, user_id, "Đóng thủ công", note=note)
    return alert


async def _close(
    session: AsyncSession, alert: Alert, now: datetime, user_id: int | None, detail: str,
    *, note: str | None = None, send: bool = True,
) -> None:  # fmt: skip
    """Đóng thủ công (resolution = manual) và đưa trạng thái về bình thường."""
    subject_key, rule_id = alert.subject_key, alert.rule_id  # cột sinh hết hạn sau khi UPDATE được flush
    alert.status, alert.resolved_at, alert.resolved_by, alert.resolution = "resolved", now, user_id, "manual"
    if note:
        alert.note = note
    rule = await repository.get_rule(session, alert.rule_id) if alert.rule_id else None
    await _record(
        session,
        alert,
        rule,
        await _subject_of(session, alert),
        "resolved",
        alert.severity,
        None,
        now,
        detail,
        send=send,
        details={"manual": True, "note": note} if note else {"manual": True},
    )
    if rule_id:
        await repository.clear_state(session, rule_id, subject_key, alert.id)


async def _subject_of(session: AsyncSession, alert: Alert) -> Subject:
    """Đối tượng của cảnh báo, đọc lại thiết bị (tên, cờ công khai/mô phỏng) để dựng tin."""
    if alert.subject_type == "node":
        node = await devices.get_node(session, alert.node_id)
        if node is not None:
            return node_subject(node)
        return Subject("node", alert.node_id, f"node {alert.node_id}", None, False, False)
    gw = await devices.get_gateway(session, alert.gateway_id)
    return gateway_subject(gw) if gw is not None else Subject("gateway", alert.gateway_id, alert.gateway_id, None,
                                                               False, False)  # fmt: skip


# ---------- quy tắc ----------


async def seed_default_rules(session: AsyncSession) -> int:
    """Nạp quy tắc mặc định 9.2 khi bảng trống (migration đã nạp; dùng cho DB test được làm sạch). Trả số đã thêm."""
    if await repository.rule_count(session):
        return 0
    for r in DEFAULT_RULES:
        session.add(AlertRule(**r))
    await session.flush()
    return len(DEFAULT_RULES)


def check_rule(data: dict) -> str | None:
    """Kiểm tra một quy tắc đầy đủ (sau khi gộp thay đổi). Trả thông điệp lỗi hoặc None."""
    kind = data.get("kind")
    if kind not in SUPPORTED_KINDS:
        return "Loại quy tắc không hỗ trợ (cảnh báo theo dự báo chưa bật)"
    if kind == "threshold":
        if data.get("metric") not in SAMPLE_COLUMNS:
            return "Thiếu hoặc sai chỉ số"
        if data.get("basis") not in ("sample", "hourly"):
            return "Cơ sở đánh giá phải là sample hoặc hourly"
        if data.get("operator") not in (">", ">=", "<", "<="):
            return "Toán tử không hợp lệ"
        return validate_levels(data.get("levels") or [], data["operator"])
    if data.get("severity") not in ("info", "warning", "critical"):
        return "Thiếu mức (severity)"
    return None


async def close_rule_alerts(session: AsyncSession, rule_id: int, now: datetime, reason: str) -> int:
    """Tắt/xóa quy tắc: đóng các cảnh báo đang mở của nó (không gửi Telegram để tránh tin hàng loạt)."""
    alerts = await repository.open_alerts_of_rule(session, rule_id)
    for alert in alerts:
        await _close(session, alert, now, None, reason, send=False)
    return len(alerts)


# ---------- nội dung ----------


def _level(state: AlertState) -> str | None:
    """Mức hiện tại đã lưu (None = bình thường)."""
    return state.level


def _time(t: datetime | None) -> str:
    """Giờ Việt Nam dạng "14:05 30/10"."""
    return to_local(t).strftime("%H:%M %d/%m") if t else "—"


def _value_detail(rule: AlertRule, value: float, at: datetime, *, hourly: bool) -> str:
    """Mô tả giá trị: "AQI 215 (giờ kết thúc 14:00 30/10)" hoặc "PM2.5 260,5 µg/m³ lúc 14:05 30/10"."""
    shown = f"{value:.0f}" if rule.metric == "aqi" else f"{value:.1f}".replace(".", ",")
    text = f"{METRIC_LABEL[rule.metric]} {shown}{METRIC_UNIT[rule.metric]}"
    return f"{text} (giờ kết thúc {_time(at)})" if hourly else f"{text} lúc {_time(at)}"


def _alert_message(rule: AlertRule, subject: Subject, detail: str) -> str:
    """Nội dung lưu ở cảnh báo: "AQI giờ — ST001 · Trạm Bách Khoa: AQI 215 (…)"."""
    return f"{rule.name} — {subject.label}: {detail}"


def _telegram_text(event: str, severity: str, rule_name: str, subject: Subject, detail: str) -> str:
    """Tin Telegram (9.4): mức, sự kiện, quy tắc, trạm/Gateway, giá trị và thời điểm, liên kết trang cảnh báo.
    Không có IP, secret, payload; pin của thiết bị công khai đã bị bỏ khỏi `detail`."""
    lines = [f"[{SEVERITY_LABEL.get(severity, severity)}] {EVENT_LABEL[event]}: {rule_name} — {subject.label}"]
    if detail:
        lines.append(detail)
    base = get_settings().public_base_url.rstrip("/")
    if base:
        lines.append(f"Xem: {base}/admin/alerts")
    return "\n".join(lines)
