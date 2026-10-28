"""API Admin đọc dữ liệu (D3b, backend_design 11.8, 12.4 A5/A7): số đo thô kèm cờ, chuỗi pin, vùng phủ 800 m,
nhật ký telemetry."""

from datetime import timedelta

import pytest

from app.modules.telemetry.qc import QcFlag
from tests.conftest import T0
from tests.fixtures.firmware import item, telemetry
from tests.integration.helpers import add_gateway, add_node, error_code, execute, rows
from tests.integration.test_devices_admin import ADMIN
from tests.integration.test_hourly_compute import add_measurement


@pytest.fixture
def node(db):
    add_gateway(db)
    return add_node(db, 1, expected_interval_s=900, interval_locked=True)


# ---------- số đo thô ----------


async def test_readings_include_excluded_rows_with_flag_names(client, db, clock, node, as_operator):
    add_measurement(db, node, T0 - timedelta(minutes=30), pm25=10.0, battery_pct=80)
    add_measurement(db, node, T0 - timedelta(minutes=20), pm25=11.0, flags=int(QcFlag.UNTRUSTED_GATEWAY))
    add_measurement(db, node, T0 - timedelta(hours=30), pm25=12.0)  # ngoài 24 giờ mặc định
    r = (await client.get(f"{ADMIN}/nodes/{node}/readings", headers=as_operator)).json()
    assert r["total"] == 2 and [m["pm25"] for m in r["items"]] == [11.0, 10.0]  # mới → cũ
    assert r["items"][0]["qc"] == ["UNTRUSTED_GATEWAY"] and r["items"][0]["trusted_at"] is None
    assert r["items"][1]["qc"] == [] and r["items"][1]["battery"] == 80
    assert r["to"] == "2026-10-15T14:00:00+07:00" and r["from"] == "2026-10-14T14:00:00+07:00"

    page = (await client.get(f"{ADMIN}/nodes/{node}/readings", params={"page_size": 1, "page": 2},
                             headers=as_operator)).json()  # fmt: skip
    assert (page["total"], [m["pm25"] for m in page["items"]]) == (2, [10.0])
    wide = await client.get(f"{ADMIN}/nodes/{node}/readings", params={"from": "2026-09-01T00:00:00"},
                            headers=as_operator)  # fmt: skip
    assert error_code(wide) == (422, "RANGE_TOO_LARGE") and wide.json()["error"]["details"] == {"max_days": 31}
    local = await client.get(f"{ADMIN}/nodes/{node}/readings", headers=as_operator,
                             params={"from": "2026-10-14T00:00:00", "to": "2026-10-14T12:00:00"})  # fmt: skip
    assert [m["pm25"] for m in local.json()["items"]] == [12.0]  # giờ không có múi giờ = giờ Việt Nam
    assert error_code(await client.get(f"{ADMIN}/nodes/99/readings", headers=as_operator)) == (404, "NODE_NOT_FOUND")


async def test_battery_series_raw_then_hourly(client, db, clock, node, as_operator):
    for minutes, pct in ((150, 90), (120, 88), (100, 86), (30, 84)):
        add_measurement(db, node, T0 - timedelta(minutes=minutes), battery_pct=pct)
    add_measurement(db, node, T0 - timedelta(minutes=10), battery_pct=5, flags=int(QcFlag.TIME_UNRELIABLE))
    raw = (await client.get(f"{ADMIN}/nodes/{node}/battery", headers=as_operator,
                            params={"from": "2026-10-15T10:00:00+07:00"})).json()  # fmt: skip
    assert (raw["resolution"], raw["battery"]) == ("raw", [90.0, 88.0, 86.0, 84.0])  # bỏ bản bị loại
    hourly = (await client.get(f"{ADMIN}/nodes/{node}/battery", headers=as_operator)).json()  # mặc định 7 ngày
    assert hourly["resolution"] == "hour"
    assert hourly["time"] == ["2026-10-15T12:00:00+07:00", "2026-10-15T13:00:00+07:00", "2026-10-15T14:00:00+07:00"]
    assert hourly["battery"] == [89.0, 86.0, 84.0]  # khung (h−1, h]: 12:00 thuộc giờ 12
    too_long = await client.get(f"{ADMIN}/nodes/{node}/battery", params={"from": "2026-01-01"}, headers=as_operator)
    assert error_code(too_long) == (422, "RANGE_TOO_LARGE")


# ---------- vùng phủ ----------


async def test_coverage_lists_gateways_within_800m_by_distance(client, db, as_operator):
    """0,005° vĩ độ ở vĩ độ 21° ≈ 553,6 m (bán kính kinh tuyến WGS84); 0,01° ≈ 1.107 m nằm ngoài 800 m."""
    node_id = add_node(db, 1)
    execute(db, "UPDATE nodes SET geom = ST_SetSRID(ST_MakePoint(105.8, 21.0), 4326)")
    for gw, lat in (("GW_FAR", 21.01), ("GW_NEAR", 21.005), ("GW_SAME", 21.0)):
        add_gateway(db, gw)
        execute(db, "UPDATE gateways SET geom = ST_SetSRID(ST_MakePoint(105.8, :lat), 4326) WHERE id = :g",
                lat=lat, g=gw)  # fmt: skip
    add_gateway(db, "GW_NOPOS")
    r = (await client.get(f"{ADMIN}/nodes/{node_id}/coverage", headers=as_operator)).json()
    assert (r["radius_m"], r["has_position"]) == (800, True)
    assert [g["id"] for g in r["gateways"]] == ["GW_SAME", "GW_NEAR"]
    assert r["gateways"][0]["distance_m"] == 0 and abs(r["gateways"][1]["distance_m"] - 553.6) < 1

    other = add_node(db, 2)
    r = (await client.get(f"{ADMIN}/nodes/{other}/coverage", headers=as_operator)).json()
    assert (r["has_position"], r["gateways"]) == (False, [])


async def test_gateway_approval_can_set_position(client, db, as_operator):
    add_gateway(db, "GW_002", status="pending")
    r = await client.post(f"{ADMIN}/gateways/GW_002/approve", headers=as_operator,
                          json={"name": "Mái C1", "latitude": 21.0, "longitude": 105.8})  # fmt: skip
    assert (r.json()["latitude"], r.json()["longitude"], r.json()["name"]) == (21.0, 105.8, "Mái C1")
    bad = await client.post(f"{ADMIN}/gateways/GW_002/approve", json={"latitude": 21.0}, headers=as_operator)
    assert error_code(bad) == (422, "INVALID_PARAMS")


# ---------- nhật ký telemetry ----------


async def test_ingest_batches_list_filter_and_detail(client, db, clock, node, as_operator):
    await client.post("/api/v1/telemetry", json=telemetry(items=[item(msg_id=1), {**item(), "node_id": "NODE_7"}]))
    clock.advance(minutes=1)
    await client.post("/api/v1/telemetry", json=telemetry(items=[item(msg_id=2, pm25=71.0)]))
    clock.advance(minutes=1)
    await client.post("/api/v1/telemetry", json=telemetry(gateway_id="GW_404", secret="sai"))  # 401

    r = (await client.get(f"{ADMIN}/ingest/batches", headers=as_operator)).json()
    assert r["total"] == 3 and [b["http_status"] for b in r["items"]] == [401, 200, 200]
    assert "payload" not in r["items"][0]
    partial = (await client.get(f"{ADMIN}/ingest/batches", params={"status": "partial"}, headers=as_operator)).json()
    assert [(b["accepted"], b["rejected"]) for b in partial["items"]] == [(1, 1)]
    ok = (await client.get(f"{ADMIN}/ingest/batches", params={"status": "ok", "gateway_id": "GW_001"},
                           headers=as_operator)).json()  # fmt: skip
    assert ok["total"] == 1 and ok["items"][0]["has_msg_id"] is True
    errors = (await client.get(f"{ADMIN}/ingest/batches", params={"status": "error"}, headers=as_operator)).json()
    assert errors["total"] == 1
    assert (await client.get(f"{ADMIN}/ingest/batches", params={"stale": True}, headers=as_operator)).json()[
        "total"
    ] == 0
    since = (await client.get(f"{ADMIN}/ingest/batches", params={"from": "2026-10-15T14:00:30+07:00"},
                              headers=as_operator)).json()  # fmt: skip
    assert since["total"] == 2

    batch_id = partial["items"][0]["id"]
    detail = (await client.get(f"{ADMIN}/ingest/batches/{batch_id}", headers=as_operator)).json()
    assert detail["payload"]["gateway_id"] == "GW_001" and "secret" not in detail["payload"]
    assert [m["msg_id"] for m in detail["measurements"]] == [1] and detail["measurements"][0]["qc"] == []
    assert error_code(await client.get(f"{ADMIN}/ingest/batches/999", headers=as_operator)) == (404, "BATCH_NOT_FOUND")


async def test_gateway_batches(client, db, clock, node, as_operator):
    add_gateway(db, "GW_002")
    await client.post("/api/v1/telemetry", json=telemetry(items=[item(msg_id=1)]))
    await client.post("/api/v1/telemetry", json=telemetry(gateway_id="GW_002", items=[item(node=2, msg_id=1)]))
    r = (await client.get(f"{ADMIN}/gateways/GW_002/batches", headers=as_operator)).json()
    assert r["total"] == 1 and r["items"][0]["gateway_id"] == "GW_002"
    assert error_code(await client.get(f"{ADMIN}/gateways/GW_404/batches", headers=as_operator)) == (
        404, "GATEWAY_NOT_FOUND",
    )  # fmt: skip


@pytest.mark.parametrize(
    "path", ["/nodes/1/readings", "/nodes/1/battery", "/nodes/1/coverage", "/ingest/batches", "/ingest/batches/1",
             "/gateways/GW_001/batches"],
)  # fmt: skip
async def test_requires_login(client, db, path):
    assert error_code(await client.get(f"{ADMIN}{path}")) == (401, "UNAUTHORIZED")


async def test_readings_show_superseded_copy(client, db, clock, as_operator):
    """A5: Admin thấy cả bản bị thay (SUPERSEDED) để đối chiếu, trang công khai thì không."""
    add_gateway(db, "GW_001")
    add_gateway(db, "GW_002", status="pending")
    node_id = add_node(db, 1)
    await client.post("/api/v1/telemetry", json=telemetry(gateway_id="GW_002"))
    clock.advance(seconds=5)
    await client.post("/api/v1/telemetry", json=telemetry(gateway_id="GW_001"))
    r = (await client.get(f"{ADMIN}/nodes/{node_id}/readings", headers=as_operator)).json()
    assert sorted(m["gateway_id"] for m in r["items"]) == ["GW_001", "GW_002"]
    old = next(m for m in r["items"] if m["gateway_id"] == "GW_002")
    assert set(old["qc"]) == {"UNTRUSTED_GATEWAY", "SUPERSEDED"} and old["superseded_at"] is not None
    assert len(rows(db, "SELECT 1 FROM measurements")) == 2
