"""API Admin hệ thống và Tổng quan (D4b, backend_design 11.8, 12.4 A2/A8, 6.9, 7.1)."""

from datetime import timedelta

import pytest

from app.core import outbox
from app.core.scheduler import run_job
from app.modules.system.service import disk_level
from tests.conftest import T0
from tests.fixtures.firmware import item, telemetry
from tests.integration.helpers import add_gateway, add_node, error_code, execute, rows, scalar

ADMIN = "/api/v1/admin"


def test_disk_level_thresholds():
    assert [disk_level(p, 70, 85) for p in (70.0, 70.1, 85.0, 85.1)] == ["ok", "warning", "warning", "critical"]


async def test_health_reports_db_model_jobs_outbox_disk(client, db, model, as_operator):
    async def ok_job():
        return {"n": 1}

    await run_job("interval_stats", ok_job)
    execute(db, "INSERT INTO outbox_events (kind, payload, status, attempts, last_error) "
                "VALUES ('x', '{}', 'failed', 10, 'boom')")  # fmt: skip
    r = (await client.get(f"{ADMIN}/system/health", headers=as_operator)).json()
    assert r["db"]["status"] == "ok" and r["db"]["extensions"]["timescaledb"] and r["db"]["extensions"]["postgis"]
    assert r["model"]["in_sync"] is True and r["model"]["loaded_sha256"] == r["model"]["active_sha256"]
    assert {"job": "interval_stats", "status": "ok"}.items() <= next(j for j in r["scheduler"]["jobs"]
                                                             if j["job"] == "interval_stats").items()  # fmt: skip
    assert r["outbox"]["failed"] == 1 and r["disk"]["level"] in ("ok", "warning", "critical")
    assert (r["disk"]["warn_pct"], r["disk"]["critical_pct"]) == (70, 85)
    measurements = next(x for x in r["tables"] if x["table"] == "measurements")
    assert measurements["chunks"] is not None  # hypertable: có số chunk
    assert any(x["table"] == "users" and x["chunks"] is None for x in r["tables"])
    text = str(r)
    assert "postgresql" not in text and "password" not in text.lower()  # không lộ URL DB/secret


async def test_jobs_and_security_events(client, db, as_operator):
    async def bad_job():
        raise RuntimeError("hỏng")

    await run_job("hourly_rollup", bad_job)
    r = (await client.get(f"{ADMIN}/system/jobs", params={"status": "error"}, headers=as_operator)).json()
    assert [(j["job"], j["status"]) for j in r["items"]] == [("hourly_rollup", "error")]
    assert "RuntimeError" in r["items"][0]["error"]
    assert any(j["application_name"].startswith("Retention") or j["hypertable"] for j in r["timescale"])

    await client.post("/api/v1/auth/login", json={"username": "admin", "password": "sai"})
    ev = (await client.get(f"{ADMIN}/system/security-events", params={"kind": "admin_login_failed"},
                           headers=as_operator)).json()  # fmt: skip
    assert ev["total"] == 1 and ev["items"][0]["severity"] in ("info", "warning")
    none = (await client.get(f"{ADMIN}/system/security-events", params={"severity": "critical"},
                             headers=as_operator)).json()  # fmt: skip
    assert none["total"] == 0


async def test_pipeline_progress(client, db, clock, as_operator):
    execute(db, "INSERT INTO hour_pipeline (hour_end, attempts, last_error) VALUES (:h, 2, 'lỗi đóng giờ')", h=T0)
    r = (await client.get(f"{ADMIN}/system/pipeline", headers=as_operator)).json()
    assert r["latest_hour"] == "2026-10-15T14:00:00+07:00"
    [p] = r["pending"]
    assert (p["hour_end"], p["attempts"], p["last_error"], p["closed_at"]) == (
        "2026-10-15T14:00:00+07:00", 2, "lỗi đóng giờ", None,
    )  # fmt: skip


async def test_outbox_failed_list_and_retry_admin_only(client, db, as_admin, as_operator):
    calls = []

    async def handler(session, payload):
        calls.append(payload)

    outbox.register_handler("test_retry", handler)
    execute(db, "INSERT INTO outbox_events (kind, partition_key, payload, status, attempts, last_error) "
                "VALUES ('test_retry', 'p:1', '{\"a\": 1}', 'failed', 10, 'boom')")  # fmt: skip
    r = (await client.get(f"{ADMIN}/system/outbox", headers=as_operator)).json()
    [e] = r["items"]
    assert (e["status"], e["attempts"], e["last_error"], e["payload"]) == ("failed", 10, "boom", {"a": 1})

    url = f"{ADMIN}/system/outbox/{e['id']}/retry"
    assert error_code(await client.post(url, headers=as_operator)) == (403, "FORBIDDEN")
    assert (await client.post(url, headers=as_admin)).json() == {"ok": True}
    assert error_code(await client.post(url, headers=as_admin)) == (409, "OUTBOX_NOT_FAILED")  # bấm lại: không nhân đôi
    [row] = rows(db, "SELECT status, attempts FROM outbox_events")
    assert (row.status, row.attempts) == ("pending", 0)
    await outbox.dispatch_once()
    await outbox.dispatch_once()
    assert calls == [{"a": 1}] and scalar(db, "SELECT status FROM outbox_events") == "done"
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'outbox.retry'") == 1
    assert error_code(await client.post(f"{ADMIN}/system/outbox/999/retry", headers=as_admin))[0] == 409


async def test_overview_counts_and_todo(client, db, clock, model, as_operator):
    add_gateway(db)
    add_gateway(db, "GW_009", status="pending")
    active = add_node(db, 1, power_source="battery")
    await client.post("/api/v1/telemetry", json=telemetry(items=[item(), {**item(), "node_id": "BAD"}]))
    execute(db, "UPDATE nodes SET battery_pct = 10 WHERE id = :n", n=active)
    add_node(db, 2, status="pending")
    execute(db, "UPDATE nodes SET geom = ST_SetSRID(ST_MakePoint(105.8, 21.0), 4326) WHERE id = :n", n=active)
    execute(db, "UPDATE node_sensors SET health = 'error' WHERE node_id = :n AND sensor = 'ccs811'", n=active)
    execute(db, "INSERT INTO forecast_runs (node_id, model_id, trigger, issue_kind, input_hour, scheduled_for, "
                "input_cutoff_at, status, eta_hours) VALUES (:n, 1, 'schedule', 'on_time', :t, :t, :t, "
                "'insufficient_history', 12)", n=active, t=T0 - timedelta(hours=1))  # fmt: skip
    execute(db, "INSERT INTO forecast_accuracy_daily (node_id, model_id, horizon_h, day, issue_kind, n, sum_abs_err, "
                "sum_sq_err, sum_err, sum_abs_err_persistence, n_persistence) "
                "VALUES (:n, 1, 3, '2026-10-14', 'on_time', 10, 100, 1000, 0, 200, 10)", n=active)  # fmt: skip

    r = (await client.get(f"{ADMIN}/overview", headers=as_operator)).json()
    d = r["devices"]
    assert d["nodes"] == {"active": 1, "pending": 1} and d["gateways"] == {"active": 1, "pending": 1}
    assert (d["public"], d["sensor_error_nodes"], d["battery_low_nodes"]) == (1, 1, 1)
    assert (r["ingest_24h"]["batches"], r["ingest_24h"]["accepted"], r["ingest_24h"]["rejected"]) == (1, 1, 1)
    f = r["forecast"]
    assert (f["nodes"], f["latest_status"], f["mae_7d"], f["persistence_mae_7d"], f["pairs_7d"]) == (
        1, {"insufficient_history": 1}, 10.0, 20.0, 10,
    )  # fmt: skip
    assert f["not_forecastable"] == [{"node_id": active, "station_code": "ST001", "status": "insufficient_history",
                                      "eta_hours": 12}]  # fmt: skip
    assert r["system"]["model_loaded"] is True
    assert r["alerts"] == {"open": 0, "by_severity": {}}  # chưa có cảnh báo nào
    kinds = {i["kind"]: (i["count"], i["target"]) for i in r["todo"]}
    assert kinds == {
        "pending_devices": (2, "/admin/devices/pending"), "sensor_error": (1, "/admin/nodes"),
        "battery_low": (1, "/admin/nodes"), "not_forecastable": (1, "/admin/forecast"),
    }  # fmt: skip


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/overview"), ("get", "/system/health"), ("get", "/system/jobs"), ("get", "/system/security-events"),
     ("get", "/system/pipeline"), ("get", "/system/outbox"), ("post", "/system/outbox/1/retry")],
)  # fmt: skip
async def test_requires_login(client, db, method, path):
    assert error_code(await getattr(client, method)(f"{ADMIN}{path}")) == (401, "UNAUTHORIZED")
