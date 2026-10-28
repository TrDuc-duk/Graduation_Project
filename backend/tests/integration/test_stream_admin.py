"""SSE Admin qua server Uvicorn thật (D4c, backend_design 11.6, 18 "SSE" R32, "Transaction thu hồi")."""

import asyncio
import contextlib
import uuid
from datetime import timedelta

import httpx
import jwt
import pytest
from sqlalchemy import text

from app.core import events, security
from app.core.db import run_in_transaction
from app.modules.auth import service as auth
from app.modules.realtime import limits
from tests.conftest import T0
from tests.integration.helpers import ADMIN_PASSWORD, add_gateway, add_node
from tests.integration.test_stream_public import TIMEOUT, Stream, notify


@pytest.fixture
def url(live_server):
    return f"{live_server}/api/v1/stream/admin"


async def login(live_server: str, username: str = "admin") -> dict:
    async with httpx.AsyncClient() as http:
        r = await http.post(f"{live_server}/api/v1/auth/login", json={"username": username, "password": ADMIN_PASSWORD})
    token = r.json()["access_token"]
    sid = jwt.decode(token, options={"verify_signature": False})["sid"]  # chỉ để test biết phiên của token
    return {"Authorization": f"Bearer {token}", "sid": sid}


@contextlib.asynccontextmanager
async def open_admin(url: str, headers: dict):
    async with (
        httpx.AsyncClient(timeout=httpx.Timeout(TIMEOUT, read=None)) as http,
        http.stream("GET", url, headers={"Authorization": headers["Authorization"]}) as r,
    ):
        assert r.status_code == 200, await r.aread()
        s = Stream(r)
        assert (await s.next())[0] == "ready"
        yield s


async def test_admin_stream_gets_all_stations_and_admin_events(url, live_server, db, users):
    add_gateway(db)
    hidden = add_node(db, 1)  # chưa có tọa độ: không lên kênh công khai, Admin vẫn thấy
    headers = await login(live_server)
    async with open_admin(url, headers) as s:
        await notify("measurement", "ST001", hidden, pm25=12.0, battery=90)
        assert await s.next() == ("measurement", {"type": "measurement", "station_id": "ST001", "node_id": hidden,
                                                  "pm25": 12.0, "battery": 90})  # fmt: skip
        await run_in_transaction(lambda x: _notify_raw(x, "model_changed", {}))  # sự kiện nội bộ: không gửi
        await run_in_transaction(lambda x: _notify_raw(x, "ingest_batch", {"accepted": 2}, gateway_id="GW_001"))
        assert await s.next() == ("ingest_batch", {"type": "ingest_batch", "gateway_id": "GW_001", "accepted": 2})


async def _notify_raw(session, kind, data, **ids):
    await events.notify(session, kind, data, **ids)


async def test_revoked_session_ends_only_that_stream(url, live_server, db, users):
    first, second = await login(live_server), await login(live_server)
    async with open_admin(url, first) as s1, open_admin(url, second) as s2:
        await run_in_transaction(lambda x: auth.revoke_session(x, uuid.UUID(first["sid"]), "admin", T0))
        assert await s1.next() == ("auth_end", {"type": "auth_end", "reason": "revoked"})
        with pytest.raises(AssertionError, match="stream đóng"):
            await s1.next()
        await notify("hourly", "ST009", 9, aqi=50)  # phiên còn lại vẫn nhận sự kiện
        assert (await s2.next())[0] == "hourly"


async def test_expired_jwt_ends_stream(url, live_server, db, users, clock):
    """JWT hết hạn khi stream đang mở → `auth_end {reason: expired}` rồi đóng."""
    headers = await login(live_server)
    issued = clock.at - timedelta(minutes=30) + timedelta(seconds=1)  # còn 1 giây là hết hạn
    token, _ = security.create_access_token(1, uuid.UUID(headers["sid"]), issued, timedelta(minutes=30))
    async with open_admin(url, {"Authorization": f"Bearer {token}"}) as s:
        clock.advance(seconds=2)  # đồng hồ giả của app không tự chạy: tua qua exp
        assert await s.next() == ("auth_end", {"type": "auth_end", "reason": "expired"})
        with pytest.raises(AssertionError, match="stream đóng"):
            await s.next()


async def test_resync_rechecks_session(url, live_server, db, users):
    """Mất LISTEN (có thể lỡ session_revoked) → trước khi gửi resync tra lại phiên; phiên đã thu hồi thì auth_end."""
    headers = await login(live_server)
    async with open_admin(url, headers) as s:
        await asyncio.sleep(0)
        events.hub.publish_local({"type": "resync"})
        assert await s.next() == ("resync", {"type": "resync"})  # phiên còn hiệu lực: resync bình thường
        # Thu hồi trực tiếp trong DB (giả lập NOTIFY bị lỡ) rồi nối lại LISTEN
        await run_in_transaction(lambda x: _revoke_without_notify(x, uuid.UUID(headers["sid"])))
        events.hub.publish_local({"type": "resync"})
        assert await s.next() == ("auth_end", {"type": "auth_end", "reason": "revoked"})


async def _revoke_without_notify(session, sid):
    await session.execute(text("UPDATE auth_sessions SET revoked_at = now(), revoke_reason = 'admin' WHERE id = :s"),
                          {"s": sid})  # fmt: skip


async def test_per_admin_limit(url, live_server, db, users):
    """Mỗi tài khoản tối đa sse_max_per_admin (10) stream; quá → 429 SSE_LIMIT; không cần đăng nhập → 401."""
    headers = await login(live_server)
    async with httpx.AsyncClient(timeout=httpx.Timeout(TIMEOUT, read=None)) as http:
        async with contextlib.AsyncExitStack() as stack:
            for _ in range(10):
                auth_header = {"Authorization": headers["Authorization"]}
                r = await stack.enter_async_context(http.stream("GET", url, headers=auth_header))
                assert r.status_code == 200
            extra = await http.get(url, headers={"Authorization": headers["Authorization"]})
            assert (extra.status_code, extra.json()["error"]["code"]) == (429, "SSE_LIMIT")
            assert limits.current()["by_admin"] == {1: 10}
        no_auth = await http.get(url)
        assert (no_auth.status_code, no_auth.json()["error"]["code"]) == (401, "UNAUTHORIZED")
    for _ in range(50):
        if not limits.current()["by_admin"]:
            break
        await asyncio.sleep(0.05)
    assert limits.current()["by_admin"] == {}
