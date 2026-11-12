"""M6 (backend_design 11.8, A7–A9, P7, R20): quản lý người dùng, cấu hình app_settings, heatmap độ phủ, xuất CSV."""

import csv
import io
from datetime import timedelta

from app.core import settings_store
from tests.conftest import T0
from tests.integration.helpers import ADMIN_PASSWORD, add_gateway, add_node, error_code, execute, rows, scalar, token
from tests.integration.test_hourly_compute import add_measurement

ADMIN = "/api/v1/admin"
H = T0
HOUR = timedelta(hours=1)


# ---------- người dùng ----------


async def test_only_admin_manages_users(client, db, as_admin, as_operator):
    assert error_code(await client.get(f"{ADMIN}/users", headers=as_operator)) == (403, "FORBIDDEN")
    r = await client.get(f"{ADMIN}/users", headers=as_admin)
    assert [(u["username"], u["role"], u["active_sessions"]) for u in r.json()["items"]] == [
        ("admin", "admin", 1), ("operator1", "operator", 1)]  # fmt: skip


async def test_create_login_disable_revokes_sessions(client, db, clock, as_admin):
    body = {"username": "tuan.nv", "password": "mat-khau-moi-123", "role": "operator", "full_name": "Nguyễn Văn Tuấn"}
    r = await client.post(f"{ADMIN}/users", json=body, headers=as_admin)
    assert r.status_code == 201 and (r.json()["username"], r.json()["is_active"]) == ("tuan.nv", True)
    assert error_code(await client.post(f"{ADMIN}/users", json=body, headers=as_admin)) == (409, "USERNAME_TAKEN")
    bad = {**body, "username": "Có Dấu", "password": "ngan"}
    assert (await client.post(f"{ADMIN}/users", json=bad, headers=as_admin)).status_code == 422

    login = await client.post("/api/v1/auth/login", json={"username": "tuan.nv", "password": "mat-khau-moi-123"})
    assert login.status_code == 200
    bearer = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert (await client.get("/api/v1/auth/me", headers=bearer)).status_code == 200

    uid = r.json()["id"]
    r = await client.patch(f"{ADMIN}/users/{uid}", json={"is_active": False}, headers=as_admin)
    assert r.status_code == 200 and r.json()["is_active"] is False and r.json()["active_sessions"] == 0
    assert error_code(await client.get("/api/v1/auth/me", headers=bearer))[0] == 401  # phiên đã bị thu hồi
    login = await client.post("/api/v1/auth/login", json={"username": "tuan.nv", "password": "mat-khau-moi-123"})
    assert login.status_code == 401
    [log] = rows(db, "SELECT changes FROM audit_logs WHERE action = 'user.update'")
    assert log.changes == {"is_active": {"old": True, "new": False}}
    assert "mat-khau" not in str(rows(db, "SELECT changes FROM audit_logs"))  # không ghi mật khẩu


async def test_reset_password_revokes_sessions(client, db, as_admin):
    uid = scalar(db, "SELECT id FROM users WHERE username = 'operator1'")
    op = await token(client, "operator1")
    r = await client.post(f"{ADMIN}/users/{uid}/reset-password", json={"new_password": "mat-khau-dat-lai-1"},
                          headers=as_admin)  # fmt: skip
    assert r.json() == {"ok": True}
    assert error_code(await client.get("/api/v1/auth/me", headers=op))[0] == 401
    old = await client.post("/api/v1/auth/login", json={"username": "operator1", "password": ADMIN_PASSWORD})
    new = await client.post("/api/v1/auth/login", json={"username": "operator1", "password": "mat-khau-dat-lai-1"})
    assert (old.status_code, new.status_code) == (401, 200)


async def test_cannot_lock_out_self_or_last_admin(client, db, as_admin):
    me = scalar(db, "SELECT id FROM users WHERE username = 'admin'")
    op = scalar(db, "SELECT id FROM users WHERE username = 'operator1'")
    for patch in ({"role": "operator"}, {"is_active": False}):
        assert error_code(await client.patch(f"{ADMIN}/users/{me}", json=patch, headers=as_admin)) == (
            409, "CANNOT_MODIFY_SELF")  # fmt: skip
    assert error_code(await client.delete(f"{ADMIN}/users/{me}", headers=as_admin)) == (409, "CANNOT_MODIFY_SELF")
    # operator1 thành admin rồi hạ lại: được, vì còn admin khác; admin cuối cùng thì không hạ được (qua người khác)
    assert (await client.patch(f"{ADMIN}/users/{op}", json={"role": "admin"}, headers=as_admin)).status_code == 200
    other = await token(client, "operator1")
    assert (await client.patch(f"{ADMIN}/users/{me}", json={"is_active": False}, headers=other)).status_code == 200
    assert error_code(await client.patch(f"{ADMIN}/users/{op}", json={"role": "operator"}, headers=other)) == (
        409, "CANNOT_MODIFY_SELF")  # fmt: skip
    execute(db, "UPDATE users SET is_active = true WHERE id = :u", u=me)


async def test_admin_lists_and_revokes_sessions_of_user(client, db, as_admin):
    uid = scalar(db, "SELECT id FROM users WHERE username = 'operator1'")
    op = await token(client, "operator1")
    sessions = (await client.get(f"{ADMIN}/users/{uid}/sessions", headers=as_admin)).json()
    assert len(sessions) == 1 and not sessions[0]["current"]  # phiên operator1 vừa đăng nhập, không phải của admin
    for s in sessions:
        assert (await client.delete(f"{ADMIN}/users/{uid}/sessions/{s['sid']}", headers=as_admin)).json() == {
            "ok": True
        }
    assert error_code(await client.get("/api/v1/auth/me", headers=op))[0] == 401
    sid = sessions[0]["sid"]
    assert error_code(await client.delete(f"{ADMIN}/users/{uid}/sessions/{sid}", headers=as_admin)) == (
        404, "SESSION_NOT_FOUND")  # fmt: skip
    assert (await client.delete(f"{ADMIN}/users/{uid}", headers=as_admin)).status_code == 204
    assert scalar(db, "SELECT count(*) FROM users WHERE id = :u", u=uid) == 0
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'user.delete'") == 1


# ---------- cấu hình ----------


async def test_settings_admin_only_validated_and_effective(client, db, as_admin, as_operator):
    assert error_code(await client.get(f"{ADMIN}/settings", headers=as_operator)) == (403, "FORBIDDEN")
    items = {i["key"]: i for i in (await client.get(f"{ADMIN}/settings", headers=as_admin)).json()["items"]}
    g = items["gateway_offline_after_s"]
    assert (g["value"], g["default"], g["editable"], g["group"]) == (900, 900, True, "devices")
    assert items["public_horizons"]["editable"] is False and items["public_horizons"]["group"] == "forecast"

    bad = {"values": {"gateway_offline_after_s": 5, "telegram_min_severity": "loud", "public_horizons": [3],
                      "khong_co": 1, "default_station_id": "ST999"}}  # fmt: skip
    r = await client.patch(f"{ADMIN}/settings", json=bad, headers=as_admin)
    assert error_code(r) == (422, "INVALID_SETTINGS")
    assert set(r.json()["error"]["details"]["fields"]) == set(bad["values"])
    assert scalar(db, "SELECT count(*) FROM app_settings") == 0  # một khóa sai → không ghi gì

    ok = {"values": {"gateway_offline_after_s": 1200.0, "telegram_enabled": False}}
    r = await client.patch(f"{ADMIN}/settings", json=ok, headers=as_admin)
    assert r.status_code == 200 and r.json()["changed"] == ["gateway_offline_after_s", "telegram_enabled"]
    assert await settings_store.get("gateway_offline_after_s") == 1200  # có hiệu lực ngay ở tiến trình này
    after = {i["key"]: i for i in r.json()["items"]}
    assert (after["telegram_enabled"]["value"], after["telegram_enabled"]["updated_by"]) == (False, "admin")
    [log] = rows(db, "SELECT changes FROM audit_logs WHERE action = 'settings.update'")
    assert log.changes["gateway_offline_after_s"] == {"old": 900, "new": 1200}
    disk = {"values": {"disk_warn_pct": 90, "disk_critical_pct": 85}}
    assert error_code(await client.patch(f"{ADMIN}/settings", json=disk, headers=as_admin)) == (422, "INVALID_SETTINGS")


async def test_concurrent_disk_threshold_patches_never_cross(client, db, as_admin):
    """Hai lần lưu song song (một nâng ngưỡng cảnh báo, một hạ ngưỡng nghiêm trọng) được xếp hàng: lần sau kiểm tra
    trên giá trị DB mới nhất, nên không bao giờ ra cặp cảnh báo ≥ nghiêm trọng; nhật ký ghi đúng giá trị cũ."""
    import asyncio

    for _ in range(5):
        execute(db, "DELETE FROM app_settings")
        settings_store.clear_cache()
        await settings_store.get("disk_warn_pct")  # cache tiến trình còn giá trị mặc định 70/85 trong suốt lần thử
        warn = client.patch(f"{ADMIN}/settings", json={"values": {"disk_warn_pct": 80}}, headers=as_admin)
        crit = client.patch(f"{ADMIN}/settings", json={"values": {"disk_critical_pct": 75}}, headers=as_admin)
        codes = sorted(r.status_code for r in await asyncio.gather(warn, crit))
        assert codes == [200, 422]
        values = dict(rows(db, "SELECT key, (value)::int FROM app_settings"))
        merged = {"disk_warn_pct": 70, "disk_critical_pct": 85, **values}
        assert merged["disk_warn_pct"] < merged["disk_critical_pct"]


async def test_audit_old_value_comes_from_db_not_cache(client, db, as_admin):
    await settings_store.get("gateway_offline_after_s")  # cache = 900 (mặc định)
    execute(db, "INSERT INTO app_settings (key, value) VALUES ('gateway_offline_after_s', '1000')")  # tiến trình khác
    r = await client.patch(f"{ADMIN}/settings", json={"values": {"gateway_offline_after_s": 1200}}, headers=as_admin)
    assert r.status_code == 200
    [log] = rows(db, "SELECT changes FROM audit_logs WHERE action = 'settings.update'")
    assert log.changes["gateway_offline_after_s"] == {"old": 1000, "new": 1200}


async def test_default_station_must_be_public(client, db, as_admin):
    node = add_node(db, 1, is_public=True)
    execute(db, "UPDATE nodes SET geom = ST_SetSRID(ST_MakePoint(105.8, 21.0), 4326) WHERE id = :id", id=node)
    r = await client.patch(f"{ADMIN}/settings", json={"values": {"default_station_id": "ST001"}}, headers=as_admin)
    assert r.status_code == 200 and await settings_store.get("default_station_id") == "ST001"


# ---------- dữ liệu ----------


def iso(t) -> str:
    return t.isoformat()


async def test_completeness_matrix(client, db, clock, as_operator):
    add_gateway(db)
    node = add_node(db, 1, expected_interval_s=1800, interval_locked=True)
    execute(
        db,
        "INSERT INTO node_hourly (node_id, hour_end, n_samples, n_excluded, n_pm25, n_pm10, n_temperature, n_humidity, "
        "n_co2, coverage, is_closed) VALUES (:n, :h, 2, 1, 2, 2, 0, 0, 0, 1, true)",
        n=node,
        h=H,
    )
    url = f"{ADMIN}/data/completeness"
    r = await client.get(url, params={"from": iso(H - 3 * HOUR), "to": iso(H + timedelta(minutes=30))},
                         headers=as_operator)  # fmt: skip
    body = r.json()
    assert len(body["hours"]) == 3 and body["hours"][-1].startswith("2026-10-15T14:00")
    [row] = body["nodes"]
    assert (row["station_code"], row["samples"], row["excluded"]) == ("ST001", [None, None, 2], [0, 0, 1])
    assert row["coverage"] == [None, None, 1.0]
    too_long = {"from": iso(H - timedelta(days=40)), "to": iso(H)}
    assert error_code(await client.get(url, params=too_long, headers=as_operator)) == (422, "RANGE_TOO_LARGE")


async def test_export_hour_csv_matches_dataset_schema(client, db, clock, as_operator):
    import pandas as pd
    from src.data_loading import load_raw_dataset

    add_gateway(db)
    node = add_node(db, 1)
    for i, aqi in enumerate((52, None)):
        execute(
            db,
            "INSERT INTO node_hourly (node_id, hour_end, n_samples, n_pm25, n_pm10, n_temperature, n_humidity, n_co2, "
            "aqi, pm25_avg, pm10_avg, humidity_avg, temperature_avg, is_closed) VALUES "
            "(:n, :h, 4, 4, 4, 4, 4, 0, :aqi, 12.345, 20.04, 70.4, 30.06, true)",
            n=node,
            h=H + i * HOUR,
            aqi=aqi,
        )
    query = {"node_id": node, "resolution": "hour", "from": iso(H - HOUR), "to": iso(H + 2 * HOUR)}
    r = await client.get(f"{ADMIN}/data/export.csv", params=query, headers=as_operator)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.headers["content-disposition"].startswith('attachment; filename="ST001_hour_')
    lines = r.text.splitlines()
    assert lines[:2] == ["time,AQI,pm10,pm2_5,Humidity,Temperature", "2026-10-15T14:00:00,52,20.0,12.34,70,30.1"]
    assert lines[2] == "2026-10-15T15:00:00,,20.0,12.34,70,30.1"  # PM cắt bớt, không làm tròn
    df = load_raw_dataset(io.StringIO(r.text))  # đọc lại bằng đúng hàm nạp dữ liệu của ML
    assert list(df.columns) == ["time", "AQI", "pm10", "pm2_5", "Humidity", "Temperature"] and len(df) == 2
    assert pd.isna(df["AQI"].iloc[1])
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'data.export'") == 1


async def test_export_hour_csv_aqi_recomputes_from_pm_columns(client, db, clock, as_operator):
    """AQI tính lại từ cột pm2_5/pm10 của CSV phải đúng bằng cột AQI, kể cả sát ngưỡng (12.099 → 50, 54.96 → 50)."""
    from src.aqi import compute_aqi

    from app.modules.hourly.aggregate import aqi_from_pm

    add_gateway(db)
    node = add_node(db, 1)
    cases = [(12.099, 20.0), (35.49, 54.96), (12.1, 54.99), (55.449, 154.95), (8.0, 300.5), (150.49, 20.0)]
    for i, (pm25, pm10) in enumerate(cases):
        execute(
            db,
            "INSERT INTO node_hourly (node_id, hour_end, n_samples, n_pm25, n_pm10, n_temperature, n_humidity, n_co2, "
            "aqi, pm25_avg, pm10_avg, is_closed) VALUES (:n, :h, 4, 4, 4, 0, 0, 0, :aqi, :p25, :p10, true)",
            n=node, h=H + i * HOUR, aqi=aqi_from_pm(pm25, pm10), p25=pm25, p10=pm10,
        )  # fmt: skip
    query = {"node_id": node, "resolution": "hour", "from": iso(H - HOUR), "to": iso(H + 7 * HOUR)}
    data = list(csv.DictReader(io.StringIO((await client.get(f"{ADMIN}/data/export.csv", params=query,
                                                             headers=as_operator)).text)))  # fmt: skip
    assert len(data) == len(cases)
    for row in data:
        assert int(compute_aqi(float(row["pm2_5"]), float(row["pm10"]))) == int(row["AQI"]), row
    assert (data[0]["pm2_5"], data[0]["AQI"]) == ("12.09", "50")
    assert (data[1]["pm10"], data[2]["pm10"]) == ("54.9", "54.9")


async def test_export_raw_csv_streams_all_rows_with_flags(client, db, clock, as_operator):
    add_gateway(db)
    node = add_node(db, 1)
    for i in range(450):  # nhiều hơn một khối ghi (200 dòng)
        add_measurement(db, node, H - timedelta(minutes=i), pm25=10.0 + i, flags=128 if i == 0 else 0)
    query = {"node_id": node, "resolution": "raw", "from": iso(H - 8 * HOUR), "to": iso(H + HOUR)}
    r = await client.get(f"{ADMIN}/data/export.csv", params=query, headers=as_operator)
    data = list(csv.DictReader(io.StringIO(r.text)))
    assert len(data) == 450 and data[0]["measured_at"] < data[-1]["measured_at"]
    assert data[-1]["qc"] == "PM_SPIKE" and data[0]["qc"] == ""
    missing = await client.get(f"{ADMIN}/data/export.csv", params={"node_id": 999}, headers=as_operator)
    assert error_code(missing) == (404, "NODE_NOT_FOUND")
    too_long = {**query, "from": iso(H - timedelta(days=40))}
    assert error_code(await client.get(f"{ADMIN}/data/export.csv", params=too_long, headers=as_operator)) == (
        422, "RANGE_TOO_LARGE")  # fmt: skip


async def test_admin_rejects_password_containing_username(client, db, as_admin):
    url = f"{ADMIN}/users"
    weak = {"username": "op.ha", "password": "op.ha12345678", "role": "operator"}
    assert error_code(await client.post(url, json=weak, headers=as_admin)) == (422, "WEAK_PASSWORD")
    r = await client.post(url, json={**weak, "password": "mat-khau-manh-1"}, headers=as_admin)
    reset = f"{url}/{r.json()['id']}/reset-password"
    r = await client.post(reset, json={"new_password": "XX-OP.HA-2026"}, headers=as_admin)
    assert error_code(r) == (422, "WEAK_PASSWORD")
