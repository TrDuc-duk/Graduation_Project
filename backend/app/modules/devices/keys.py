"""Khóa riêng của Gateway (review 07/11/2026; quyết định 07–08/11/2026).

Vòng đời:
1. Gateway tự sinh *claim token* (32 byte ngẫu nhiên, hex) và gửi lúc đăng ký; DB chỉ giữ SHA-256 của nó.
   Gateway đăng ký từ trước: Admin bấm "Cấp khóa" mở cửa sổ 30 phút, claim đầu tiên gửi kèm heartbeat/telemetry
   trong cửa sổ được ghi nhận.
2. Admin duyệt Gateway (hoặc bấm "Cấp khóa") → `key_version` ≥ 1.
3. Request dùng secret chung kèm đúng claim → response mang `device_key` (giao lại cùng khóa cho tới khi Gateway
   gửi request ký đúng đầu tiên, phòng response bị mất).
4. Từ request ký đúng đầu tiên (`key_confirmed_at`), secret chung bị từ chối với Gateway này (chống giả mã GW).
5. Request ký: header `X-Gateway-Id`, `X-Key-Version`, `X-Counter`, `X-Signature` =
   hex(HMAC-SHA256(khóa, "gateway_id\\ncounter\\nsha256_hex(body)")); bộ đếm phải lớn hơn lần trước (chống phát lại).

Khóa = HKDF-SHA256(GATEWAY_KEY_MASTER, info = "aqi/gateway/<id>/v<phiên bản>"), nên DB không lưu khóa.
"""

import hashlib
import hmac
import re
from dataclasses import dataclass
from datetime import datetime, timedelta

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.modules.audit import service as audit
from app.modules.devices import repository
from app.modules.devices.models import Gateway

MIN_MASTER_BYTES = 32
CLAIM_WINDOW = timedelta(minutes=30)
DEVICE_ACTOR = "gateway"  # người thực hiện trong audit khi Gateway tự nhận/dùng khóa
_CLAIM_RE = re.compile(r"^[0-9a-f]{64}$")


class DeviceKeyError(Exception):
    """Request ký không hợp lệ; `code` gửi cho firmware (KEY_ROTATED thì firmware tự lấy khóa mới)."""

    def __init__(self, code: str, message: str):
        super().__init__(code)
        self.code, self.message = code, message


@dataclass(frozen=True)
class Delivery:
    """Khóa giao cho Gateway trong response (hex 64 ký tự) cùng phiên bản."""

    device_key: str
    key_version: int


# ---------- hàm thuần ----------


def master_ready() -> bool:
    """Đã đặt GATEWAY_KEY_MASTER đủ dài chưa (chưa đặt thì không cấp khóa riêng)."""
    return len(get_settings().gateway_key_master.encode()) >= MIN_MASTER_BYTES


def derive_key(gateway_id: str, version: int) -> bytes:
    """Khóa 32 byte của Gateway ở một phiên bản; cùng đầu vào luôn ra cùng khóa."""
    if not master_ready():
        raise RuntimeError("GATEWAY_KEY_MASTER phải có ít nhất 32 byte (sinh bằng openssl rand -hex 32)")
    hkdf = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=f"aqi/gateway/{gateway_id}/v{version}".encode())
    return hkdf.derive(get_settings().gateway_key_master.encode())


def valid_claim(token: object) -> bool:
    """Claim token hợp lệ: chuỗi 64 ký tự hex thường (32 byte)."""
    return isinstance(token, str) and bool(_CLAIM_RE.match(token))


def claim_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def sign(key: bytes, gateway_id: str, counter: int, body: bytes) -> str:
    """Chữ ký hex của một request (firmware tính y hệt bằng mbedtls)."""
    message = f"{gateway_id}\n{counter}\n{hashlib.sha256(body).hexdigest()}".encode()
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def has_device_key(gateway: Gateway) -> bool:
    """Gateway đã dùng khóa riêng (đã gửi request ký đúng) ở phiên bản hiện hành: không nhận secret chung nữa."""
    return gateway.key_version > 0 and gateway.key_confirmed_at is not None


# ---------- trong transaction ----------


async def verify_signed(
    session: AsyncSession, gateway_id: str, version: int, counter: int, signature: str, body: bytes, now: datetime
) -> None:
    """Kiểm tra request ký (khóa dòng Gateway): sai → DeviceKeyError; đúng → ghi bộ đếm, đánh dấu đã dùng khóa."""
    gateway = await repository.get_gateway(session, gateway_id, for_update=True)
    if gateway is None or gateway.key_version == 0 or not master_ready():
        raise DeviceKeyError("NO_DEVICE_KEY", "Gateway chưa được cấp khóa riêng")
    if version != gateway.key_version:
        raise DeviceKeyError("KEY_ROTATED", "Khóa đã được cấp lại, cần lấy khóa mới")
    expected = sign(derive_key(gateway_id, version), gateway_id, counter, body)
    if not hmac.compare_digest(expected, signature.lower()):
        raise DeviceKeyError("BAD_SIGNATURE", "Sai chữ ký")
    if counter <= gateway.auth_counter:
        raise DeviceKeyError("REPLAYED", "Bộ đếm không tăng (request cũ hoặc bị phát lại)")
    gateway.auth_counter = counter
    if gateway.key_confirmed_at is None:
        gateway.key_confirmed_at = now
        await audit.record(session, "gateway.key_confirmed", username=DEVICE_ACTOR, entity_type="gateway",
                           entity_id=gateway_id, changes={"key_version": version})  # fmt: skip


async def on_shared_secret(
    session: AsyncSession, gateway_id: str, claim: object, ip: str | None, now: datetime
) -> tuple[str | None, Delivery | None]:
    """Request dùng secret chung (đã đúng): trả (mã lỗi hoặc None, khóa cần giao hoặc None).

    - Gateway đã dùng khóa riêng → "DEVICE_KEY_REQUIRED" (người có secret chung không giả được mã GW này).
    - Đang mở cửa sổ nhận mã và chưa có claim → ghi nhận claim đầu tiên (giờ, IP).
    - Đã cấp khóa và claim đúng → giao khóa (giao lại được tới khi khóa được dùng lần đầu).
    - Claim sai → "CLAIM_MISMATCH" (request vẫn được nhận như trước, chỉ không giao khóa).
    """
    gateway = await repository.get_gateway(session, gateway_id, for_update=True)
    if gateway is None:
        return None, None
    if has_device_key(gateway):
        return "DEVICE_KEY_REQUIRED", None
    if not valid_claim(claim):
        return None, None
    if gateway.key_claim_hash is None:
        if gateway.key_claim_window_until is None or now > gateway.key_claim_window_until:
            return None, None
        gateway.key_claim_hash, gateway.key_claimed_at, gateway.key_claimed_ip = claim_hash(claim), now, ip
        gateway.key_claim_window_until = None
        await audit.record(session, "gateway.key_claimed", username=DEVICE_ACTOR, entity_type="gateway",
                           entity_id=gateway_id, changes={}, ip=ip)  # fmt: skip
    elif not hmac.compare_digest(gateway.key_claim_hash, claim_hash(claim)):
        return "CLAIM_MISMATCH", None
    if gateway.key_version == 0 or not master_ready() or gateway.status != "active":
        return None, None
    if gateway.key_delivered_at is None:
        gateway.key_delivered_at = now
        await audit.record(session, "gateway.key_delivered", username=DEVICE_ACTOR, entity_type="gateway",
                           entity_id=gateway_id, changes={"key_version": gateway.key_version}, ip=ip)  # fmt: skip
    return None, Delivery(derive_key(gateway_id, gateway.key_version).hex(), gateway.key_version)


def set_claim_at_provision(gateway: Gateway, claim: str | None, ip: str | None, now: datetime) -> None:
    """Gateway mới đăng ký kèm claim token: lưu hash (cấp khóa khi Admin duyệt)."""
    if claim is not None:
        gateway.key_claim_hash, gateway.key_claimed_at, gateway.key_claimed_ip = claim_hash(claim), now, ip


def enable_on_approve(gateway: Gateway) -> bool:
    """Khi duyệt: Gateway đã có claim và server có khóa gốc → bật khóa phiên bản 1. Trả True nếu vừa bật."""
    if gateway.key_version == 0 and gateway.key_claim_hash is not None and master_ready():
        gateway.key_version = 1
        return True
    return False


def issue(gateway: Gateway, now: datetime) -> dict:
    """Admin "Cấp khóa"/"Cấp lại khóa": tăng phiên bản, chờ Gateway lấy lại bằng claim; chưa có claim thì mở
    cửa sổ nhận mã 30 phút. Trả thay đổi để ghi audit."""
    old = gateway.key_version
    gateway.key_version = old + 1
    gateway.key_delivered_at = gateway.key_confirmed_at = None
    gateway.auth_counter = 0
    changes: dict = {"key_version": {"old": old, "new": gateway.key_version}}
    if gateway.key_claim_hash is None:
        gateway.key_claim_window_until = now + CLAIM_WINDOW
        changes["claim_window_until"] = gateway.key_claim_window_until.isoformat()
    return changes
