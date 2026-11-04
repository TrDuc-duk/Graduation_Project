"""Cảnh báo (backend_design 9, 18 "Cảnh báo"): vòng đời nhiều mức, mốc đã xử lý R17, chạy bù bước 2, thiết bị,
API Admin và quyền (P7), dọn dữ liệu."""

import asyncio
import json
from datetime import timedelta

import psycopg
import pytest

from app.core import outbox
from app.core.db import run_in_transaction
from app.core.events import _libpq_dsn
from app.modules.alerts import service as alerts
from app.modules.alerts.jobs import device_status
from app.modules.pipeline import service as pipeline
from app.modules.system.jobs import cleanup
from tests.conftest import T0
from tests.fixtures.firmware import item, telemetry
from tests.integration.helpers import add_gateway, add_node, error_code, execute, rows, scalar
from tests.integration.test_hourly_compute import add_measurement

H = T0  # 14:00 giờ Việt Nam
HOUR = timedelta(hours=1)
ADMIN = "/api/v1/admin"


@pytest.fixture
async def rules(db):
    """Quy tắc mặc định 9.2 (DB test bị làm sạch sau mỗi test nên nạp lại)."""
    await run_in_transaction(alerts.seed_default_rules)


@pytest.fixture
def node(db):
    """Gateway GW_001 và node ST001 chu kỳ 30 phút (khóa), active."""
    add_gateway(db)
    return add_node(db, 1, expected_interval_s=1800, interval_locked=True)


def hour_row(db, node_id: int, hour_end, aqi: int) -> None:
    """Một giờ đã đóng của node với AQI giờ cho trước."""
    execute(
        db,
        "INSERT INTO node_hourly (node_id, hour_end, n_samples, n_pm25, n_pm10, n_temperature, n_humidity, n_co2, aqi, "
        "is_closed) VALUES (:n, :h, 4, 4, 4, 0, 0, 0, :aqi, true)",
        n=node_id,
        h=hour_end,
        aqi=aqi,
    )


def measurement(db, node_id: int, at, pm25: float) -> int:
    """Một số đo đáng tin; trả id."""
    add_measurement(db, node_id, at, pm25=pm25)
    return scalar(db, "SELECT max(id) FROM measurements")


def events(db) -> list:
    return rows(db, "SELECT * FROM alert_events ORDER BY id")


async def hourly(h, catchup=False) -> int:
    return await run_in_transaction(lambda s: alerts.evaluate_hourly(s, h, catchup=catchup))


async def samples(node_id: int, ids: list[int]) -> int:
    return await run_in_transaction(lambda s: alerts.evaluate_samples(s, node_id, ids))


# ---------- vòng đời nhiều mức (9.1, R26) ----------


async def test_hourly_aqi_two_levels_lifecycle(db, clock, rules, node):
    """Ví dụ 9.1: 160 → mở warning; 215 → nâng critical; 195 → vẫn critical; 185 → hạ warning; 135 → đóng."""
    for i, aqi in enumerate((160, 215, 195, 185, 135)):
        hour_row(db, node, H + i * HOUR, aqi)
        await hourly(H + i * HOUR)
    assert [e.event for e in events(db)] == ["opened", "escalated", "deescalated", "resolved"]
    [a] = rows(db, "SELECT * FROM alerts")
    assert (a.status, a.resolution, a.severity, a.peak_severity) == ("resolved", "auto", "warning", "critical")
    assert (a.first_value, a.peak_value, a.last_value, a.opened_at, a.resolved_at) == (160, 215, 135, H, H + 4 * HOUR)
    assert a.message.startswith("AQI giờ — ST001 · Node 1: AQI 185")
    [state] = rows(db, "SELECT level, current_alert_id, watermark_at FROM alert_states")
    assert (state.level, state.current_alert_id, state.watermark_at) == (None, None, H + 4 * HOUR)
    # Kênh Telegram tắt (test không có token): mỗi sự kiện opened/escalated/resolved vẫn có một dòng `skipped`
    sent = rows(db, "SELECT n.status, e.event FROM notifications n JOIN alert_events e ON e.id = n.alert_event_id")
    assert sorted((s.event, s.status) for s in sent) == [("escalated", "skipped"), ("opened", "skipped"),
                                                          ("resolved", "skipped")]  # fmt: skip


async def test_catchup_hour_only_records_late_exceedance(db, clock, rules, node):
    """Giờ cũ khi chạy bù: chỉ ghi lịch sử, không mở cảnh báo, không tạo tin (7.1)."""
    hour_row(db, node, H, 220)
    await hourly(H, catchup=True)
    assert scalar(db, "SELECT count(*) FROM alerts") == 0
    [late] = events(db)
    assert (late.event, late.alert_id, late.severity, late.value) == ("late_exceedance", None, "critical", 220)
    assert scalar(db, "SELECT count(*) FROM notifications") == 0

    hour_row(db, node, H + HOUR, 160)
    await hourly(H + HOUR)
    await hourly(H)  # giờ không mới hơn mốc → chỉ lịch sử, không đổi trạng thái hiện tại
    [a] = rows(db, "SELECT status, severity FROM alerts")
    assert (a.status, a.severity) == ("open", "warning")
    assert [e.event for e in events(db)] == ["late_exceedance", "opened", "late_exceedance"]


async def test_samples_out_of_order_r17(db, clock, rules, node):
    """Mẫu A vượt ngưỡng, mẫu B bình thường, B xử lý trước A: A không mở cảnh báo nhưng có trong lịch sử."""
    a = measurement(db, node, H - timedelta(minutes=10), 300)
    b = measurement(db, node, H - timedelta(minutes=5), 20)
    assert await samples(node, [b]) == 1
    assert await samples(node, [a]) == 0
    assert scalar(db, "SELECT count(*) FROM alerts") == 0
    [late] = events(db)
    assert (late.event, late.value, late.occurred_at) == ("late_exceedance", 300, H - timedelta(minutes=10))

    c = measurement(db, node, H, 300.5)
    assert await samples(node, [c]) == 1
    assert await samples(node, [c]) == 0  # chạy lại cùng sự kiện outbox: không đổi gì thêm
    [alert] = rows(db, "SELECT kind, severity, status, trigger_count FROM alerts")
    assert (alert.kind, alert.severity, alert.status, alert.trigger_count) == ("threshold", "critical", "open", 1)


async def test_untrusted_samples_are_ignored(db, clock, rules, node):
    """Mẫu qua Gateway chưa duyệt / thời điểm không tin cậy không dùng cho cảnh báo theo mẫu (bảng ở 6.4)."""
    add_measurement(db, node, H, pm25=400.0, flags=1 << 9, trusted_at=H)  # TIME_UNRELIABLE
    m = scalar(db, "SELECT max(id) FROM measurements")
    assert await samples(node, [m]) == 0
    assert scalar(db, "SELECT count(*) FROM alert_events") == 0


async def test_ingest_to_telegram_end_to_end(client, db, clock, rules, node, monkeypatch):
    """PM2.5 > 250 qua cổng thiết bị → outbox → cảnh báo critical → tin Telegram (server giả) có trạm, giá trị,
    liên kết; không có IP/secret."""
    import httpx

    from app.core.config import get_settings
    from app.modules.notify import service as notify

    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:fake")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "-100")
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://aqi.example")
    get_settings.cache_clear()
    sent = []

    def fake(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"ok": True})

    await notify.use_transport(httpx.MockTransport(fake))
    try:
        clock.at = H
        r = await client.post("/api/v1/telemetry", json=telemetry("GW_001", [item(node=1, pm25=300.0)]))
        assert r.status_code == 200
        await outbox.dispatch_once()
        [a] = rows(db, "SELECT kind, severity, status FROM alerts")
        assert (a.kind, a.severity, a.status) == ("threshold", "critical", "open")
        assert scalar(db, "SELECT status FROM notifications") == "pending"
        assert await notify.send_pending(H) == {"sent": 1, "merged": 0}
    finally:
        await notify.use_transport(None)
        get_settings.cache_clear()
    [msg] = sent
    assert msg["chat_id"] == "-100"
    assert msg["text"].startswith("[NGHIÊM TRỌNG] Mở cảnh báo: Bụi mịn tăng đột biến — ST001 · Node 1")
    assert "PM2.5 300,0 µg/m³" in msg["text"] and "https://aqi.example/admin/alerts" in msg["text"]
    assert "secret" not in msg["text"].lower() and "127.0.0.1" not in msg["text"]
    assert scalar(db, "SELECT status FROM notifications") == "sent"


# ---------- trạng thái thiết bị (9.3, job device_status) ----------


class Listener:
    """Kết nối LISTEN aqi_events riêng để xem sự kiện realtime (chỉ giao sau commit)."""

    async def __aenter__(self):
        self.conn = await psycopg.AsyncConnection.connect(_libpq_dsn(), autocommit=True)
        await self.conn.execute("LISTEN aqi_events")
        return self

    async def collect(self, timeout: float = 0.5) -> list[dict]:
        out = []
        try:
            async with asyncio.timeout(timeout):
                async for n in self.conn.notifies():
                    out.append(json.loads(n.payload))
        except TimeoutError:
            pass
        return out

    async def __aexit__(self, *exc):
        await self.conn.close()


def alert_kinds(db) -> dict:
    return {r.kind: (r.severity, r.status) for r in rows(db, "SELECT kind, severity, status FROM alerts")}


async def test_device_status_offline_battery_sensor(db, clock, rules):
    """Node 30 phút mất 66 phút → offline (65 phút); Gateway 16 phút → offline (15 phút); pin 15 % → mở, 25 % vẫn mở,
    30 % đóng; cảm biến lỗi 3 lần liên tiếp → mở, hết lỗi → đóng. Phát device_status và station_status."""
    clock.at = H
    add_gateway(db, last_seen_at=H - timedelta(minutes=16), connectivity="online")
    node = add_node(db, 1, expected_interval_s=1800, interval_locked=True, last_seen_at=H - timedelta(minutes=66),
                    connectivity="online", battery_pct=15, power_source="battery")  # fmt: skip
    execute(db, "INSERT INTO node_sensors (node_id, sensor, enabled, error_streak) VALUES (:n, 'pms7003', true, 3)",
            n=node)  # fmt: skip
    async with Listener() as listen:
        stats = await device_status()
        got = await listen.collect()
    assert stats["changes"] == 2
    assert {(e["type"], e.get("node_id"), e.get("gateway_id"), e["data"].get("connectivity")) for e in got
            if e["type"] == "device_status"} == {("device_status", node, None, "offline"),
                                                 ("device_status", None, "GW_001", "offline")}  # fmt: skip
    assert [e["data"] for e in got if e["type"] == "station_status"] == [{"online": False}]
    assert {e["type"] for e in got} >= {"alert_opened"}
    assert alert_kinds(db) == {"node_offline": ("warning", "open"), "gateway_offline": ("critical", "open"),
                               "battery_low": ("warning", "open"), "sensor_error": ("warning", "open")}  # fmt: skip
    msg = scalar(db, "SELECT message FROM alerts WHERE kind = 'battery_low'")
    assert "15 %" not in msg  # node công khai: không đưa mức pin vào nội dung (9.4)

    # Nhận lại dữ liệu, pin 25 %, cảm biến hết lỗi
    clock.at = H + timedelta(minutes=1)
    execute(db, "UPDATE nodes SET last_seen_at = :t, battery_pct = 25", t=clock.at)
    execute(db, "UPDATE node_sensors SET error_streak = 0")
    execute(db, "UPDATE gateways SET last_seen_at = :t", t=clock.at)
    await device_status()
    assert alert_kinds(db) == {"node_offline": ("warning", "resolved"), "gateway_offline": ("critical", "resolved"),
                               "battery_low": ("warning", "open"), "sensor_error": ("warning", "resolved")}  # fmt: skip
    execute(db, "UPDATE nodes SET battery_pct = 30")
    await device_status()
    assert alert_kinds(db)["battery_low"] == ("warning", "resolved")
    assert scalar(db, "SELECT connectivity FROM nodes") == "online"


async def test_external_power_never_alerts_battery_and_retired_closes(db, clock, rules):
    clock.at = H
    node = add_node(db, 1, last_seen_at=H, connectivity="online", battery_pct=5, power_source="external")
    await device_status()
    assert "battery_low" not in alert_kinds(db)
    execute(db, "UPDATE nodes SET power_source = 'battery'")
    await device_status()
    assert alert_kinds(db)["battery_low"] == ("warning", "open")
    execute(db, "UPDATE nodes SET status = 'retired', retired_at = :t WHERE id = :n", t=H, n=node)
    await device_status()  # cảnh báo chỉ áp dụng cho thiết bị active
    assert scalar(db, "SELECT status FROM alerts") == "resolved"
    assert scalar(db, "SELECT count(*) FROM notifications WHERE status = 'pending'") == 0


async def test_new_trusted_sample_closes_node_offline(client, db, clock, rules, node):
    clock.at = H
    execute(db, "UPDATE nodes SET last_seen_at = :t, connectivity = 'online'", t=H - timedelta(hours=2))
    await device_status()
    assert alert_kinds(db)["node_offline"] == ("warning", "open")
    clock.at = H + timedelta(minutes=2)
    assert (await client.post("/api/v1/telemetry", json=telemetry("GW_001", [item(node=1)]))).status_code == 200
    await outbox.dispatch_once()  # không chờ job device_status
    assert alert_kinds(db)["node_offline"] == ("warning", "resolved")


# ---------- bước 2 của đường ống ----------


async def test_pipeline_step_2_latest_hour_changes_state_catchup_hour_is_skipped(db, clock, rules, node):
    for minutes in (-30, 30, 90):
        add_measurement(db, node, H + timedelta(minutes=minutes), pm25=160.0, pm10=50.0)
    await pipeline.run(H + timedelta(minutes=3))  # giờ 14:00 là giờ đóng mới nhất → mở cảnh báo
    await pipeline.run(H + 2 * HOUR + timedelta(minutes=3))  # 15:00 chạy bù, 16:00 mới nhất
    p = {r.hour_end: r for r in rows(db, "SELECT * FROM hour_pipeline")}
    assert (p[H].alerts_skipped, p[H + HOUR].alerts_skipped, p[H + 2 * HOUR].alerts_skipped) == (False, True, False)
    assert all(p[h].alerts_done_at is not None for h in p)
    [a] = rows(db, "SELECT id, severity, status, trigger_count FROM alerts")
    assert (a.severity, a.status, a.trigger_count) == ("critical", "open", 2)
    evs = [(e.event, e.alert_id, e.occurred_at) for e in events(db)]
    assert evs == [("opened", a.id, H), ("late_exceedance", a.id, H + HOUR)]  # sự cố muộn gắn với cảnh báo đang mở


# ---------- API Admin ----------


@pytest.fixture
async def open_alert(db, clock, rules, node) -> int:
    clock.at = H
    execute(db, "UPDATE nodes SET last_seen_at = :t, connectivity = 'online'", t=H - timedelta(hours=2))
    await device_status()
    return scalar(db, "SELECT id FROM alerts")


async def test_operator_lists_acknowledges_and_resolves(client, db, open_alert, as_operator):
    r = await client.get(f"{ADMIN}/alerts?status=active", headers=as_operator)
    body = r.json()
    assert r.status_code == 200 and body["total"] == 1 and body["open_by_severity"] == {"warning": 1}
    [row] = body["items"]
    assert (row["station_code"], row["rule_name"], row["status"]) == ("ST001", "Node mất kết nối", "open")
    r = await client.post(f"{ADMIN}/alerts/{open_alert}/acknowledge", json={"note": "Đang kiểm tra"},
                          headers=as_operator)  # fmt: skip
    assert r.status_code == 200 and (r.json()["status"], r.json()["note"]) == ("acknowledged", "Đang kiểm tra")
    r = await client.post(f"{ADMIN}/alerts/{open_alert}/resolve", json={}, headers=as_operator)
    assert r.status_code == 200 and (r.json()["status"], r.json()["resolution"]) == ("resolved", "manual")
    assert error_code(await client.post(f"{ADMIN}/alerts/{open_alert}/resolve", json={}, headers=as_operator)) == (
        409, "ALERT_RESOLVED")  # fmt: skip
    detail = (await client.get(f"{ADMIN}/alerts/{open_alert}", headers=as_operator)).json()
    assert [e["event"] for e in detail["events"]] == ["opened", "acknowledged", "resolved"]
    assert {n["status"] for n in detail["notifications"]} == {"skipped"}
    assert [r.action for r in rows(db, "SELECT action FROM audit_logs WHERE action LIKE 'alert%' ORDER BY id")] == [
        "alert.acknowledge", "alert.resolve"]  # fmt: skip
    # Đóng tay đưa trạng thái về bình thường: lần đánh giá sau mở cảnh báo mới (điều kiện vẫn còn)
    await device_status()
    assert scalar(db, "SELECT count(*) FROM alerts WHERE status = 'open'") == 1
    assert error_code(await client.get(f"{ADMIN}/alerts/999", headers=as_operator)) == (404, "ALERT_NOT_FOUND")


async def test_rules_only_admin_can_change(client, db, open_alert, as_admin, as_operator):
    assert (await client.get(f"{ADMIN}/alert-rules", headers=as_operator)).status_code == 200
    new = {"name": "PM10 cao", "kind": "threshold", "metric": "pm10", "basis": "hourly", "operator": ">",
           "levels": [{"severity": "warning", "threshold": 150, "clear_threshold": 120}]}  # fmt: skip
    assert error_code(await client.post(f"{ADMIN}/alert-rules", json=new, headers=as_operator)) == (403, "FORBIDDEN")
    bad = {**new, "levels": [{"severity": "warning", "threshold": 150, "clear_threshold": 160}]}
    assert error_code(await client.post(f"{ADMIN}/alert-rules", json=bad, headers=as_admin)) == (422, "INVALID_RULE")
    forecast = {**new, "kind": "forecast", "basis": "forecast"}
    assert error_code(await client.post(f"{ADMIN}/alert-rules", json=forecast, headers=as_admin)) == (
        422, "INVALID_RULE")  # fmt: skip
    r = await client.post(f"{ADMIN}/alert-rules", json=new, headers=as_admin)
    assert r.status_code == 201 and r.json()["enabled"] is True

    offline_rule = scalar(db, "SELECT rule_id FROM alerts WHERE id = :a", a=open_alert)
    patch = {"enabled": False}
    assert error_code(await client.patch(f"{ADMIN}/alert-rules/{offline_rule}", json=patch, headers=as_operator)) == (
        403, "FORBIDDEN")  # fmt: skip
    r = await client.patch(f"{ADMIN}/alert-rules/{offline_rule}", json=patch, headers=as_admin)
    assert r.status_code == 200 and r.json()["enabled"] is False
    assert scalar(db, "SELECT status FROM alerts WHERE id = :a", a=open_alert) == "resolved"  # tắt quy tắc → đóng
    assert (await client.delete(f"{ADMIN}/alert-rules/{offline_rule}", headers=as_admin)).status_code == 204
    assert scalar(db, "SELECT rule_id FROM alerts WHERE id = :a", a=open_alert) is None  # lịch sử giữ lại
    actions = [r.action for r in rows(db, "SELECT action FROM audit_logs WHERE action LIKE 'alert%' ORDER BY id")]
    assert actions == ["alert_rule.create", "alert_rule.update", "alert_rule.delete"]


async def test_overview_counts_open_alerts_and_critical_todo(client, db, clock, rules, as_operator):
    clock.at = H
    add_gateway(db, last_seen_at=H - timedelta(hours=1), connectivity="online")
    await device_status()
    r = (await client.get(f"{ADMIN}/overview", headers=as_operator)).json()
    assert r["alerts"] == {"open": 1, "by_severity": {"critical": 1}}
    assert {"kind": "critical_alerts", "count": 1, "target": "/admin/alerts"} in r["todo"]


async def test_notify_test_endpoint(client, db, as_admin, as_operator, monkeypatch):
    import httpx

    from app.core.config import get_settings
    from app.modules.notify import service as notify

    assert error_code(await client.post(f"{ADMIN}/system/notify-test", headers=as_operator)) == (403, "FORBIDDEN")
    r = await client.post(f"{ADMIN}/system/notify-test", headers=as_admin)
    assert error_code(r) == (502, "NOTIFY_FAILED") and "Kênh Telegram tắt" in r.json()["error"]["details"]["reason"]
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:fake")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "-100")
    get_settings.cache_clear()
    sent = []
    await notify.use_transport(httpx.MockTransport(lambda req: sent.append(req) or httpx.Response(200, json={})))
    try:
        assert (await client.post(f"{ADMIN}/system/notify-test", headers=as_admin)).json() == {"ok": True}
    finally:
        await notify.use_transport(None)
        get_settings.cache_clear()
    assert len(sent) == 1 and "bot123:fake" in str(sent[0].url)
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'system.notify_test'") == 2


# ---------- dọn dữ liệu (job cleanup) ----------


async def test_cleanup_deletes_only_expired_rows(db, clock, open_alert):
    now = H
    old, recent = now - timedelta(days=400), now - timedelta(days=1)
    for at in (old, recent):
        execute(db, "INSERT INTO job_runs (job, started_at, status) VALUES ('x', :t, 'ok')", t=at)
        execute(db, "INSERT INTO security_events (occurred_at, kind, severity) VALUES (:t, 'x', 'info')", t=at)
        execute(db, "INSERT INTO audit_logs (occurred_at, action) VALUES (:t, 'x')", t=at)
        execute(db, "INSERT INTO outbox_events (kind, payload, status, processed_at) VALUES ('x', '{}', 'done', :t)",
                t=at)  # fmt: skip
    execute(db, "UPDATE alerts SET status = 'resolved', resolved_at = :t", t=old)
    deleted = await cleanup()
    assert {k: deleted[k] for k in ("job_runs", "security_events", "audit_logs", "outbox_events", "alerts")} == {
        "job_runs": 1, "security_events": 1, "audit_logs": 1, "outbox_events": 1, "alerts": 1}  # fmt: skip
    assert scalar(db, "SELECT count(*) FROM alert_events") == 0  # lịch sử của cảnh báo đã xóa đi theo
    assert scalar(db, "SELECT count(*) FROM job_runs") == 1


async def test_seed_only_fills_empty_table(db):
    assert await run_in_transaction(alerts.seed_default_rules) == 6
    assert await run_in_transaction(alerts.seed_default_rules) == 0
    assert scalar(db, "SELECT count(*) FROM alert_rules WHERE kind = 'forecast'") == 0  # phần AI để sau
