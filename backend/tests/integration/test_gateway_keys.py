"""Khóa riêng của Gateway (devices.keys): claim token, giao khóa, request ký HMAC, bộ đếm, cấp lại khóa."""

import json
from datetime import timedelta

import pytest

from app.core.config import get_settings
from app.modules.devices import keys
from tests.fixtures.firmware import PROVISION_KEY, SECRET, heartbeat, item, provision_gateway, telemetry
from tests.integration.helpers import add_gateway, add_node, rows, scalar

API = "/api/v1"
ADMIN = "/api/v1/admin"
CLAIM = "ab" * 32
OTHER_CLAIM = "cd" * 32


async def provision_with_claim(client, claim: str = CLAIM) -> str:
    """Gateway mới đăng ký kèm claim token; trả mã GW."""
    body = {**provision_gateway(), "provision_key": PROVISION_KEY, "claim_token": claim}
    r = await client.post(f"{API}/provision/gateway", json=body)
    assert r.status_code == 201
    return r.json()["data"]["id"]


async def shared(client, gateway_id: str = "GW_001", claim: str | None = CLAIM, path: str = "/telemetry/heartbeat"):
    """Request dùng secret chung như firmware cũ, kèm claim token (nếu có)."""
    body = heartbeat(gateway_id) if path.endswith("heartbeat") else telemetry(gateway_id)
    if claim is not None:
        body["claim_token"] = claim
    return await client.post(f"{API}{path}", json=body)


async def signed(client, key_hex: str, counter: int, gateway_id: str = "GW_001", version: int = 1,
                 path: str = "/telemetry", body: dict | None = None, tamper: bool = False):  # fmt: skip
    """Request ký bằng khóa riêng như firmware mới (không gửi secret)."""
    payload = body or {"gateway_id": gateway_id, "data": [item(msg_id=counter % 256)]}
    raw = json.dumps(payload).encode()
    sig = keys.sign(bytes.fromhex(key_hex), gateway_id, counter, raw)
    headers = {"Content-Type": "application/json", "X-Gateway-Id": gateway_id, "X-Key-Version": str(version),
               "X-Counter": str(counter), "X-Signature": sig}  # fmt: skip
    return await client.post(f"{API}{path}", content=raw + (b" " if tamper else b""), headers=headers)


async def key_state(client, as_admin, gateway_id: str = "GW_001") -> dict:
    return (await client.get(f"{ADMIN}/gateways/{gateway_id}", headers=as_admin)).json()["key"]


async def approved_with_key(client, as_admin) -> str:
    """Đăng ký kèm claim → duyệt → lấy khóa qua heartbeat; trả khóa hex."""
    gid = await provision_with_claim(client)
    assert (await client.post(f"{ADMIN}/gateways/{gid}/approve", json={}, headers=as_admin)).status_code == 200
    r = await shared(client, gid)
    assert r.status_code == 200
    return r.json()["device_key"]


async def test_full_lifecycle_claim_approve_deliver_sign(client, db, clock, as_admin):
    gid = await provision_with_claim(client)
    assert scalar(db, "SELECT octet_length(key_claim_hash) FROM gateways") == 32
    r = await shared(client, gid)  # chưa duyệt: không có khóa
    assert r.status_code == 200 and "device_key" not in r.json()

    await client.post(f"{ADMIN}/gateways/{gid}/approve", json={}, headers=as_admin)
    state = await key_state(client, as_admin, gid)
    assert (state["version"], state["has_claim"], state["delivered_at"]) == (1, True, None)

    first = (await shared(client, gid)).json()
    assert first["success"] is True and first["key_version"] == 1 and len(first["device_key"]) == 64
    assert first["device_key"] == keys.derive_key(gid, 1).hex()
    again = (await shared(client, gid, path="/telemetry")).json()  # response trước có thể bị mất: giao lại
    assert again["device_key"] == first["device_key"]

    r = await signed(client, first["device_key"], counter=5, gateway_id=gid)
    assert r.status_code == 200 and "device_key" not in r.json() and r.json()["success"] is True
    assert scalar(db, "SELECT count(*) FROM measurements") == 2
    state = await key_state(client, as_admin, gid)
    assert state["confirmed_at"] is not None and state["counter"] == 5

    for claim in (CLAIM, None):  # đã dùng khóa riêng: secret chung bị từ chối, kể cả kèm đúng claim
        r = await shared(client, gid, claim=claim)
        assert r.status_code == 401 and r.json()["code"] == "DEVICE_KEY_REQUIRED"
    actions = [a for (a,) in rows(db, "SELECT action FROM audit_logs WHERE action LIKE 'gateway.key%' ORDER BY id")]
    assert actions == ["gateway.key_delivered", "gateway.key_confirmed"]


async def test_wrong_claim_gets_no_key_but_request_still_accepted(client, db, as_admin):
    gid = await provision_with_claim(client)
    await client.post(f"{ADMIN}/gateways/{gid}/approve", json={}, headers=as_admin)
    r = await shared(client, gid, claim=OTHER_CLAIM)
    assert r.status_code == 200 and "device_key" not in r.json()
    assert rows(db, "SELECT details->>'reason' FROM security_events WHERE kind = 'device_auth_failed'") == [
        ("claim_mismatch",)
    ]
    assert scalar(db, "SELECT key_delivered_at FROM gateways") is None


async def test_signed_request_errors(client, db, as_admin):
    key = await approved_with_key(client, as_admin)
    assert (await signed(client, key, counter=10)).status_code == 200

    cases = {
        "REPLAYED": await signed(client, key, counter=10),  # phát lại đúng request cũ
        "REPLAYED ": await signed(client, key, counter=9),  # bộ đếm lùi
        "BAD_SIGNATURE": await signed(client, "00" * 32, counter=11),  # khóa sai
        "BAD_SIGNATURE ": await signed(client, key, counter=12, tamper=True),  # body bị sửa sau khi ký
        "KEY_ROTATED": await signed(client, key, counter=13, version=2),
        "NO_DEVICE_KEY": await signed(client, key, counter=14, gateway_id="GW_404"),
    }
    for code, r in cases.items():
        assert (r.status_code, r.json()["code"]) == (401, code.strip()), code
    mismatch = await signed(client, key, counter=15, body={"gateway_id": "GW_999", "data": [item()]})
    assert (mismatch.status_code, mismatch.json()["code"]) == (401, "BAD_SIGNATURE")
    assert scalar(db, "SELECT auth_counter FROM gateways WHERE id = 'GW_001'") == 10  # lỗi không ăn bộ đếm
    assert scalar(db, "SELECT count(*) FROM security_events WHERE kind = 'device_auth_failed'") == 7
    assert (await signed(client, key, counter=16, path="/telemetry/heartbeat",
                         body={"gateway_id": "GW_001"})).status_code == 200  # fmt: skip


async def test_signed_errors_count_toward_ip_limit(client, db, as_admin):
    key = await approved_with_key(client, as_admin)
    codes = [(await signed(client, key, counter=1, version=9)).status_code for _ in range(21)]
    assert codes[:20] == [401] * 20 and codes[20] == 429


async def test_reissue_rotates_key(client, db, as_admin, as_operator):
    key = await approved_with_key(client, as_admin)
    assert (await signed(client, key, counter=100)).status_code == 200
    r = await client.post(f"{ADMIN}/gateways/GW_001/key", headers=as_operator)
    assert r.status_code == 403  # chỉ admin
    r = await client.post(f"{ADMIN}/gateways/GW_001/key", headers=as_admin)
    assert r.status_code == 200 and r.json()["key"]["version"] == 2 and r.json()["key"]["confirmed_at"] is None

    old = await signed(client, key, counter=101)
    assert (old.status_code, old.json()["code"]) == (401, "KEY_ROTATED")
    new_key = (await shared(client)).json()["device_key"]  # firmware lấy khóa mới bằng claim
    assert new_key != key and new_key == keys.derive_key("GW_001", 2).hex()
    assert (await signed(client, new_key, counter=102, version=2)).status_code == 200
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'gateway.key_issue'") == 1


async def test_existing_gateway_claims_only_inside_admin_window(client, db, clock, as_admin):
    add_gateway(db)  # Gateway đăng ký từ trước, chưa có claim
    r = await shared(client)  # chưa mở cửa sổ: claim không được ghi nhận
    assert r.status_code == 200 and "device_key" not in r.json()
    assert scalar(db, "SELECT key_claim_hash FROM gateways") is None

    r = await client.post(f"{ADMIN}/gateways/GW_001/key", headers=as_admin)
    assert r.json()["key"]["claim_window_until"] == "2026-10-15T14:30:00+07:00"
    clock.advance(minutes=10)
    first = await shared(client, claim=CLAIM, path="/telemetry")
    assert first.json()["device_key"] == keys.derive_key("GW_001", 1).hex()
    state = await key_state(client, as_admin)
    assert state["has_claim"] and state["claimed_ip"] == "127.0.0.1" and state["claim_window_until"] is None
    stolen = await shared(client, claim=OTHER_CLAIM)  # claim thứ hai bị từ chối
    assert "device_key" not in stolen.json()


async def test_claim_window_expires(client, db, clock, as_admin):
    add_gateway(db)
    await client.post(f"{ADMIN}/gateways/GW_001/key", headers=as_admin)
    clock.advance(minutes=31)
    r = await shared(client)
    assert "device_key" not in r.json() and scalar(db, "SELECT key_claim_hash FROM gateways") is None


async def test_issue_key_rules(client, db, as_admin, monkeypatch):
    add_gateway(db, "GW_002", status="pending")
    r = await client.post(f"{ADMIN}/gateways/GW_002/key", headers=as_admin)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "GATEWAY_NOT_ACTIVE")
    add_gateway(db)
    monkeypatch.setenv("GATEWAY_KEY_MASTER", "")
    get_settings.cache_clear()
    try:
        r = await client.post(f"{ADMIN}/gateways/GW_001/key", headers=as_admin)
        assert (r.status_code, r.json()["error"]["code"]) == (409, "KEY_MASTER_NOT_SET")
        assert (await key_state(client, as_admin))["master_ready"] is False
    finally:
        get_settings.cache_clear()


async def test_approve_without_claim_keeps_shared_secret(client, db, as_admin):
    r = await client.post(f"{API}/provision/gateway", json={**provision_gateway(), "provision_key": PROVISION_KEY})
    gid = r.json()["data"]["id"]
    await client.post(f"{ADMIN}/gateways/{gid}/approve", json={}, headers=as_admin)
    assert (await key_state(client, as_admin, gid))["version"] == 0
    assert (await shared(client, gid, claim=None)).status_code == 200


async def test_secrets_never_logged(client, db, as_admin):
    key = await approved_with_key(client, as_admin)
    payloads = json.dumps([p for (p,) in rows(db, "SELECT payload FROM ingest_batches")])
    for secret in (CLAIM, key, SECRET, PROVISION_KEY):
        assert secret not in payloads
    audit = json.dumps([c for (c,) in rows(db, "SELECT changes FROM audit_logs")])
    assert CLAIM not in audit and key not in audit


@pytest.mark.parametrize("claim", ["ABCD" * 16, "ab" * 31, 123])
async def test_bad_claim_format_rejected_at_provision(client, db, claim):
    body = {**provision_gateway(), "provision_key": PROVISION_KEY, "claim_token": claim}
    assert (await client.post(f"{API}/provision/gateway", json=body)).status_code == 400


async def test_provision_key_only_from_header(client, db):
    add_gateway(db)
    r = await client.get(f"{API}/provision/gateways", params={"provision_key": PROVISION_KEY})
    assert r.status_code == 401
    r = await client.get(f"{API}/provision/gateways", headers={"X-Provision-Key": PROVISION_KEY})
    assert r.status_code == 200 and [g["id"] for g in r.json()["data"]] == ["GW_001"]


async def test_nodes_still_ingest_after_key_switch(client, db, as_admin):
    """Đổi sang khóa riêng không ảnh hưởng node: số đo ký vẫn vào đúng node như trước."""
    key = await approved_with_key(client, as_admin)
    node = add_node(db, 1)
    assert (await signed(client, key, counter=1)).status_code == 200
    assert scalar(db, "SELECT count(*) FROM measurements WHERE node_id = :n", n=node) >= 1


def test_derive_and_sign_are_deterministic():
    k1, k2 = keys.derive_key("GW_001", 1), keys.derive_key("GW_001", 2)
    assert len(k1) == 32 and k1 != k2 and k1 != keys.derive_key("GW_002", 1)
    sig = keys.sign(k1, "GW_001", 7, b"{}")
    assert sig == keys.sign(k1, "GW_001", 7, b"{}") and sig != keys.sign(k1, "GW_001", 8, b"{}")
    assert keys.valid_claim(CLAIM) and not keys.valid_claim("AB" * 32) and not keys.valid_claim(None)


def test_claim_window_is_30_minutes():
    """Khoảng thời gian cửa sổ nhận mã đúng 30 phút như đã chốt."""
    assert timedelta(minutes=30) == keys.CLAIM_WINDOW
