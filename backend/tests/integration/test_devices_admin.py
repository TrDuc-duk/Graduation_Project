"""API Admin thiết bị (D3a, backend_design 11.8, 12.4 A3/A5, P7, R30): duyệt Gateway/node, vòng đời, quyền, audit."""

from datetime import timedelta

import pytest

from app.core import outbox
from app.core.db import run_in_transaction
from app.modules.hourly import service as hourly
from app.modules.ingest import handlers
from app.modules.telemetry.qc import QcFlag
from tests.conftest import T0
from tests.fixtures.firmware import item, telemetry
from tests.integration.helpers import add_gateway, add_node, error_code, execute, rows, scalar, token

ADMIN = "/api/v1/admin"
H14 = T0  # 14:00 giờ Việt Nam
GRACE = timedelta(seconds=180)
DEVICE_LOGS = "SELECT * FROM audit_logs WHERE entity_type <> 'user' ORDER BY id"  # bỏ nhật ký tạo tài khoản test


def audit_actions(db) -> list[str]:
    return [r.action for r in rows(db, DEVICE_LOGS)]


# ---------- A3: Gateway lạ → chờ duyệt → duyệt → dữ liệu vào giờ ----------


async def test_a3_unknown_gateway_approved_data_becomes_trusted_and_hours_recomputed(client, db, clock, as_operator):
    clock.at = H14 - timedelta(minutes=20)
    assert (await client.post("/api/v1/telemetry", json=telemetry("GW_013", [item(node=76)]))).status_code == 200
    await hourly.close_hour(H14, H14 + GRACE)
    [row] = rows(db, "SELECT n_samples, n_excluded, revision FROM node_hourly")
    assert (row.n_samples, row.n_excluded, row.revision) == (0, 1, 0)  # dữ liệu cách ly chưa vào trung bình

    pending = (await client.get(f"{ADMIN}/devices/pending", headers=as_operator)).json()
    [gw] = pending["gateways"]
    [node] = pending["nodes"]
    assert (gw["id"], gw["records"], gw["registered_via"]) == ("GW_013", 1, "auto_discovered")
    assert gw["sample_payload"]["gateway_id"] == "GW_013" and "secret" not in gw["sample_payload"]
    assert (node["device_code"], node["records"], node["last_gateway_id"]) == ("NODE_076", 1, None)

    clock.at = H14 + timedelta(minutes=10)
    r = await client.post(f"{ADMIN}/gateways/GW_013/approve", json={"name": "Gateway C1"}, headers=as_operator)
    assert r.status_code == 200 and (r.json()["status"], r.json()["name"]) == ("active", "Gateway C1")
    [event] = rows(db, "SELECT kind, partition_key, payload FROM outbox_events WHERE kind = 'gateway_approved'")
    assert event.partition_key == "gateway:GW_013" and event.payload["gateway_id"] == "GW_013"

    await outbox.dispatch_once()
    [m] = rows(db, "SELECT qc_flags, trusted_at FROM measurements")
    assert not m.qc_flags & QcFlag.UNTRUSTED_GATEWAY and m.trusted_at == clock.at  # trusted_at = lúc duyệt
    [n] = rows(db, "SELECT status, last_heard_at, last_gateway_id, battery_pct FROM nodes")
    assert (n.status, n.last_heard_at, n.last_gateway_id, n.battery_pct) == (
        "pending", H14 - timedelta(minutes=20), "GW_013", 92,
    )  # fmt: skip
    assert scalar(db, "SELECT count(*) FROM hourly_recompute_queue") == 1

    await hourly.process_recompute_queue(clock.at)
    [row] = rows(db, "SELECT n_samples, n_excluded, revision, pm25_avg FROM node_hourly")
    assert (row.n_samples, row.n_excluded, row.revision, row.pm25_avg) == (1, 0, 1, 70.0)

    node_id = node["id"]
    r = await client.post(f"{ADMIN}/nodes/{node_id}/approve", headers=as_operator,
                          json={"name": "Trạm Bách Khoa", "latitude": 21.005, "longitude": 105.843,
                                "district": "Hai Bà Trưng"})  # fmt: skip
    assert r.status_code == 200 and (r.json()["status"], r.json()["latitude"]) == ("active", 21.005)
    public = (await client.get("/api/v1/public/stations")).json()
    assert [s["id"] for s in public["items"]] == ["ST001"]
    assert audit_actions(db) == ["gateway.approve", "node.approve"]
    pending = (await client.get(f"{ADMIN}/devices/pending", headers=as_operator)).json()
    assert pending == {"gateways": [], "nodes": []}


async def test_approval_handler_is_idempotent(client, db, clock, as_admin):
    clock.at = H14 - timedelta(minutes=20)
    await client.post("/api/v1/telemetry", json=telemetry("GW_013", [item(node=76)]))
    clock.at = H14 + timedelta(minutes=10)
    await client.post(f"{ADMIN}/gateways/GW_013/approve", json={}, headers=as_admin)
    payload = {"gateway_id": "GW_013", "approved_at": clock.at.isoformat()}
    for _ in range(2):
        await run_in_transaction(lambda s: handlers.on_gateway_approved(s, payload))
    [m] = rows(db, "SELECT qc_flags, trusted_at, superseded_at FROM measurements")
    assert (m.qc_flags, m.trusted_at, m.superseded_at) == (0, clock.at, None)


async def test_approval_reconciles_duplicate_copies_by_rank(client, db, clock, as_admin):
    """Bản qua Gateway chờ duyệt (giờ tin cậy) và bản qua Gateway active nhưng TIME_UNRELIABLE cùng nội dung: sau khi
    duyệt, bản đầu hạng cao hơn nên bản kia bị SUPERSEDED và giờ của nó được tính lại (6.5)."""
    add_gateway(db, "GW_001")
    add_gateway(db, "GW_002", status="pending")
    node_id = add_node(db, 1, expected_interval_s=900, interval_locked=True)
    at = H14 - timedelta(minutes=30)
    insert = (
        "INSERT INTO measurements (node_id, gateway_id, seq, time_source, payload_hash, measured_at, received_at, "
        "trusted_at, qc_flags, msg_id, pm25) VALUES (:n, :g, 0, 'received', 42, :m, :r, :t, :f, 7, 10)"
    )
    execute(db, insert, n=node_id, g="GW_002", m=at, r=at, t=None, f=int(QcFlag.UNTRUSTED_GATEWAY))
    late = at + timedelta(minutes=1)
    execute(db, insert, n=node_id, g="GW_001", m=late, r=late, t=late, f=int(QcFlag.TIME_UNRELIABLE))

    clock.at = H14 + timedelta(minutes=10)
    await client.post(f"{ADMIN}/gateways/GW_002/approve", json={}, headers=as_admin)
    await outbox.dispatch_once()
    copies = {r.gateway_id: r for r in rows(db, "SELECT gateway_id, qc_flags, superseded_at FROM measurements")}
    assert copies["GW_002"].superseded_at is None and copies["GW_002"].qc_flags == 0
    assert copies["GW_001"].superseded_at == clock.at and copies["GW_001"].qc_flags & QcFlag.SUPERSEDED


# ---------- node: tạo, sửa, vòng đời ----------


async def test_create_node_with_address_checks(client, db, clock, as_operator):
    add_node(db, 5)
    add_node(db, 6, status="retired", retired_at=T0 - timedelta(days=3))
    body = {"name": "Trạm mới", "expected_interval_s": 600}
    assert error_code(await client.post(f"{ADMIN}/nodes", json={**body, "lora_addr": 5}, headers=as_operator)) == (
        409, "ADDRESS_TAKEN",
    )  # fmt: skip
    r = await client.post(f"{ADMIN}/nodes", json={**body, "lora_addr": 6}, headers=as_operator)
    assert error_code(r) == (409, "ADDRESS_QUARANTINED") and r.json()["error"]["details"] == {"addr": 6}

    r = await client.post(f"{ADMIN}/nodes", json={**body, "lora_addr": 7, "latitude": 21.0, "longitude": 105.8},
                          headers=as_operator)  # fmt: skip
    assert r.status_code == 201
    node = r.json()
    assert (node["device_code"], node["station_code"], node["status"], node["registered_via"]) == (
        "NODE_007", "ST003", "active", "admin",
    )  # fmt: skip
    assert (node["expected_interval_s"], node["latitude"], node["longitude"]) == (600, 21.0, 105.8)
    [log] = rows(db, DEVICE_LOGS)
    assert (log.action, log.username, log.changes["lora_addr"]) == ("node.create", "operator1", 7)


async def test_patch_node_records_changes_and_relocation(client, db, clock, as_operator):
    node_id = add_node(db, 1, name="Cũ")
    r = await client.patch(f"{ADMIN}/nodes/{node_id}", headers=as_operator,
                           json={"name": "Mới", "latitude": 21.0, "longitude": 105.8, "is_public": False})  # fmt: skip
    assert r.status_code == 200 and (r.json()["name"], r.json()["is_public"]) == ("Mới", False)
    [log] = rows(db, DEVICE_LOGS)
    assert log.action == "node.update"
    assert log.changes["name"] == {"old": "Cũ", "new": "Mới"}
    assert log.changes["position"] == {"old": [None, None], "new": [21.0, 105.8]}

    same = await client.patch(f"{ADMIN}/nodes/{node_id}", json={"name": "Mới"}, headers=as_operator)
    assert same.status_code == 200 and len(audit_actions(db)) == 1  # không đổi gì thì không ghi audit


@pytest.mark.parametrize(
    "body",
    [
        {"lora_addr": 9},  # trường không được sửa
        {"status": "active"},
        {"latitude": 21.0},  # thiếu kinh độ
        {"name": None},  # cột NOT NULL
        {"environment": "space"},
        {"expected_interval_s": 1},
    ],
)
async def test_patch_node_rejects_unknown_or_bad_fields(client, db, as_operator, body):
    node_id = add_node(db, 1)
    assert error_code(await client.patch(f"{ADMIN}/nodes/{node_id}", json=body, headers=as_operator)) == (
        422, "INVALID_PARAMS",
    )  # fmt: skip


async def test_interval_lock_requires_expected_interval(client, db, as_operator):
    node_id = add_node(db, 1)
    r = await client.patch(f"{ADMIN}/nodes/{node_id}", json={"interval_locked": True}, headers=as_operator)
    assert error_code(r) == (422, "INTERVAL_REQUIRED")


async def test_approve_only_pending_node(client, db, as_operator):
    node_id = add_node(db, 1)
    r = await client.post(f"{ADMIN}/nodes/{node_id}/approve", json={"name": "X"}, headers=as_operator)
    assert error_code(r) == (409, "NODE_NOT_PENDING")
    assert error_code(await client.post(f"{ADMIN}/nodes/999/approve", json={"name": "X"}, headers=as_operator)) == (
        404, "NODE_NOT_FOUND",
    )  # fmt: skip


async def test_retire_node_keeps_data_and_frees_address_after_quarantine(client, db, clock, as_operator):
    node_id = add_node(db, 1, first_data_at=T0)
    r = await client.post(f"{ADMIN}/nodes/{node_id}/retire", headers=as_operator)
    assert r.status_code == 200 and (r.json()["status"], r.json()["retired_at"]) == (
        "retired",
        "2026-10-15T14:00:00+07:00",
    )
    assert error_code(await client.post(f"{ADMIN}/nodes/{node_id}/retire", headers=as_operator)) == (
        409,
        "NODE_RETIRED",
    )
    body = {"name": "Thay thế", "lora_addr": 1}
    assert error_code(await client.post(f"{ADMIN}/nodes", json=body, headers=as_operator))[1] == "ADDRESS_QUARANTINED"
    clock.advance(days=31)
    again = await token(client, "operator1")  # access token cũ đã hết hạn
    assert (await client.post(f"{ADMIN}/nodes", json=body, headers=again)).status_code == 201


async def test_delete_node_only_admin_and_only_without_data(client, db, as_admin, as_operator):
    fresh = add_node(db, 1)
    used = add_node(db, 2, first_data_at=T0)  # dữ liệu có thể đã hết hạn lưu, vẫn không xóa hẳn được (R30)
    assert error_code(await client.delete(f"{ADMIN}/nodes/{fresh}", headers=as_operator)) == (403, "FORBIDDEN")
    assert error_code(await client.delete(f"{ADMIN}/nodes/{used}", headers=as_admin)) == (409, "NODE_HAS_DATA")
    assert (await client.delete(f"{ADMIN}/nodes/{fresh}", headers=as_admin)).json() == {"ok": True}
    assert [r.id for r in rows(db, "SELECT id FROM nodes")] == [used]
    [log] = rows(db, DEVICE_LOGS)
    assert (log.action, log.entity_id, log.changes["device_code"]) == ("node.delete", str(fresh), "NODE_001")


async def test_delete_node_referenced_by_forecast_runs_is_refused(client, db, as_admin):
    """Node active chưa có số đo nhưng đã có lần chạy dự báo `no_data`: không xóa (FK), trả 409 thay vì 500."""
    node_id = add_node(db, 1)
    execute(db, "INSERT INTO ml_models (dir_name, model_version, bundle_sha256, horizons, nan_policy, "
                "required_history_hours, feature_count, feature_columns_sha256, summary) "
                "VALUES ('v1', 'v1', 'x', '{1}', 'no_fill', 73, 1, 'y', '{}')")  # fmt: skip
    execute(db, "INSERT INTO forecast_runs (node_id, model_id, trigger, issue_kind, input_hour, scheduled_for, "
                "input_cutoff_at, status) VALUES (:n, 1, 'schedule', 'on_time', :t, :t, :t, 'no_data')",
            n=node_id, t=T0)  # fmt: skip
    assert error_code(await client.delete(f"{ADMIN}/nodes/{node_id}", headers=as_admin)) == (409, "NODE_IN_USE")
    assert scalar(db, "SELECT count(*) FROM nodes") == 1 and audit_actions(db) == []


async def test_list_and_detail_nodes(client, db, as_operator):
    add_gateway(db)
    a = add_node(db, 1, name="Bách Khoa")
    add_node(db, 2, name="Cầu Giấy", status="pending")
    execute(db, "INSERT INTO node_gateway_links (node_id, gateway_id, first_seen_at, last_seen_at, packet_count) "
                "VALUES (:n, 'GW_001', :t, :t, 3)", n=a, t=T0)  # fmt: skip
    r = (await client.get(f"{ADMIN}/nodes", params={"status": "pending"}, headers=as_operator)).json()
    assert (r["total"], [n["name"] for n in r["items"]]) == (1, ["Cầu Giấy"])
    r = (await client.get(f"{ADMIN}/nodes", params={"q": "bách"}, headers=as_operator)).json()
    assert [n["id"] for n in r["items"]] == [a]
    detail = (await client.get(f"{ADMIN}/nodes/{a}", headers=as_operator)).json()
    assert detail["lora_addr"] == 1 and detail["gateways"][0]["packet_count"] == 3
    assert (await client.get(f"{ADMIN}/nodes", params={"page_size": 500}, headers=as_operator)).status_code == 422


async def test_sensor_toggle_is_audited(client, db, as_operator):
    node_id = add_node(db, 1)
    r = await client.patch(f"{ADMIN}/nodes/{node_id}/sensors/ccs811", json={"enabled": False, "note": "hỏng"},
                           headers=as_operator)  # fmt: skip
    assert r.status_code == 200 and (r.json()["enabled"], r.json()["note"]) == (False, "hỏng")
    [s] = (await client.get(f"{ADMIN}/nodes/{node_id}/sensors", headers=as_operator)).json()
    assert s["sensor"] == "ccs811" and s["enabled"] is False
    assert audit_actions(db) == ["sensor.update"]
    assert (await client.patch(f"{ADMIN}/nodes/{node_id}/sensors/bme280", json={"enabled": True},
                               headers=as_operator)).status_code == 422  # fmt: skip


async def test_node_without_position_is_not_public(client, db, as_operator):
    node_id = add_node(db, 1)
    assert (await client.get("/api/v1/public/stations")).json()["items"] == []
    await client.patch(f"{ADMIN}/nodes/{node_id}", json={"latitude": 21.0, "longitude": 105.8}, headers=as_operator)
    assert len((await client.get("/api/v1/public/stations")).json()["items"]) == 1


# ---------- Gateway ----------


async def test_gateway_disable_reapprove_and_retire(client, db, clock, as_operator):
    add_gateway(db, "GW_002", status="pending")
    r = await client.patch(f"{ADMIN}/gateways/GW_002", json={"status": "disabled", "location_desc": "Mái nhà"},
                           headers=as_operator)  # fmt: skip
    assert r.status_code == 200 and (r.json()["status"], r.json()["location_desc"]) == ("disabled", "Mái nhà")
    assert (await client.post(f"{ADMIN}/gateways/GW_002/approve", json={}, headers=as_operator)).json()["status"] == (
        "active"
    )
    assert error_code(await client.post(f"{ADMIN}/gateways/GW_002/approve", json={}, headers=as_operator)) == (
        409, "GATEWAY_NOT_PENDING",
    )  # fmt: skip
    assert (await client.post(f"{ADMIN}/gateways/GW_002/retire", headers=as_operator)).json()["status"] == "retired"
    assert error_code(await client.post(f"{ADMIN}/gateways/GW_002/approve", json={}, headers=as_operator))[0] == 409
    assert error_code(await client.patch(f"{ADMIN}/gateways/GW_002", json={"status": "disabled"},
                                         headers=as_operator)) == (409, "GATEWAY_RETIRED")  # fmt: skip
    assert error_code(await client.patch(f"{ADMIN}/gateways/GW_002", json={"status": "active"},
                                         headers=as_operator)) == (422, "INVALID_PARAMS")  # fmt: skip
    assert audit_actions(db) == ["gateway.update", "gateway.approve", "gateway.retire"]
    assert error_code(await client.get(f"{ADMIN}/gateways/GW_404", headers=as_operator)) == (404, "GATEWAY_NOT_FOUND")


async def test_gateway_list_detail_and_nodes(client, db, as_operator):
    add_gateway(db, "GW_001")
    add_gateway(db, "GW_002", status="pending")
    node_id = add_node(db, 1)
    execute(db, "INSERT INTO node_gateway_links (node_id, gateway_id, first_seen_at, last_seen_at, packet_count) "
                "VALUES (:n, 'GW_001', :t, :t, 5)", n=node_id, t=T0)  # fmt: skip
    r = (await client.get(f"{ADMIN}/gateways", params={"status": "pending"}, headers=as_operator)).json()
    assert [g["id"] for g in r["items"]] == ["GW_002"] and r["total"] == 1
    [n] = (await client.get(f"{ADMIN}/gateways/GW_001/nodes", headers=as_operator)).json()
    assert (n["device_code"], n["packet_count"]) == ("NODE_001", 5)
    r = await client.patch(f"{ADMIN}/gateways/GW_001", json={"lora_network_id": 99}, headers=as_operator)
    assert error_code(r) == (404, "NETWORK_NOT_FOUND")


# ---------- mạng LoRa, quyền ----------


async def test_lora_networks_admin_only(client, db, as_admin, as_operator):
    body = {"code": "campus-b", "name": "Cơ sở B"}
    assert error_code(await client.post(f"{ADMIN}/lora-networks", json=body, headers=as_operator)) == (403, "FORBIDDEN")
    r = await client.post(f"{ADMIN}/lora-networks", json=body, headers=as_admin)
    assert r.status_code == 201 and r.json()["code"] == "campus-b"
    assert error_code(await client.post(f"{ADMIN}/lora-networks", json=body, headers=as_admin)) == (
        409, "NETWORK_CODE_TAKEN",
    )  # fmt: skip
    net = r.json()["id"]
    assert error_code(await client.patch(f"{ADMIN}/lora-networks/{net}", json={"name": "B"},
                                         headers=as_operator)) == (403, "FORBIDDEN")  # fmt: skip
    assert (await client.patch(f"{ADMIN}/lora-networks/{net}", json={"note": "khu B"}, headers=as_admin)).json()[
        "note"
    ] == "khu B"
    codes = [n["code"] for n in (await client.get(f"{ADMIN}/lora-networks", headers=as_operator)).json()]
    assert codes == ["default", "campus-b"]
    assert audit_actions(db) == ["lora_network.create", "lora_network.update"]

    r = await client.post(f"{ADMIN}/nodes", json={"name": "B1", "lora_addr": 1, "lora_network_id": net},
                          headers=as_admin)  # fmt: skip
    assert r.status_code == 201 and r.json()["lora_network_id"] == net
    r = await client.post(f"{ADMIN}/nodes", json={"name": "X", "lora_addr": 1, "lora_network_id": 99}, headers=as_admin)
    assert error_code(r) == (404, "NETWORK_NOT_FOUND")


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/nodes"), ("post", "/nodes/1/retire"), ("get", "/gateways"), ("get", "/devices/pending"),
     ("get", "/lora-networks")],
)  # fmt: skip
async def test_admin_api_requires_login(client, db, method, path):
    assert error_code(await getattr(client, method)(f"{ADMIN}{path}")) == (401, "UNAUTHORIZED")


async def test_failed_operation_writes_no_audit(client, db, as_admin):
    """Thao tác bị từ chối không để lại nhật ký giả (audit ghi chung transaction)."""
    add_node(db, 1, first_data_at=T0)
    await client.delete(f"{ADMIN}/nodes/1", headers=as_admin)
    assert audit_actions(db) == []


async def test_errors_follow_language(client, db, as_admin):
    r = await client.get(f"{ADMIN}/nodes/42", headers={**as_admin, "Accept-Language": "en"})
    assert r.json()["error"]["message"] == "Node not found."
