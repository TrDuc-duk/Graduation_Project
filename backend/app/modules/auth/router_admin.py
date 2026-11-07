"""API Admin quản lý người dùng `/api/v1/admin/users*` (backend_design 11.8, A9, P7, R20). Chỉ `admin`.

Khóa tài khoản, đặt lại mật khẩu, xóa: thu hồi mọi phiên của người đó (stream đang mở nhận `auth_end`). Mọi thao tác
ghi có audit; không bao giờ ghi mật khẩu vào nhật ký hay response.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core import timeutil
from app.core.db import run_in_transaction
from app.core.errors import AppError
from app.core.i18n import t
from app.modules.audit import service as audit
from app.modules.auth import repository, service
from app.modules.auth.deps import AdminOnly, lang_of
from app.modules.auth.models import User
from app.modules.auth.schemas import SessionOut
from app.modules.auth.service import UserAdminError

router = APIRouter(prefix="/admin", tags=["admin"])

UserId = Annotated[int, Path(ge=1)]
Role = Literal["admin", "operator"]
USERNAME = r"^[a-z0-9._-]{3,50}$"


class UserIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(pattern=USERNAME)
    password: str = Field(min_length=10, max_length=200)
    role: Role
    full_name: str | None = Field(None, max_length=100)


class UserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = Field(None, max_length=100)
    role: Role | None = None
    is_active: bool | None = None


class PasswordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    new_password: str = Field(min_length=10, max_length=200)


@router.get("/users")
async def list_users(_: AdminOnly) -> dict:
    """Mọi tài khoản kèm trạng thái khóa đăng nhập và số phiên còn hiệu lực."""
    now = timeutil.now()
    rows = await run_in_transaction(lambda s: service.list_users(s, now))
    return {"items": [_user_out(u, n, now) for u, n in rows]}


@router.post("/users", status_code=201)
async def create_user(body: UserIn, actor: AdminOnly, request: Request) -> dict:
    """Thêm tài khoản (tên đăng nhập chữ thường, số, `._-`; mật khẩu ≥ 10 ký tự)."""
    now = timeutil.now()

    async def work(s):
        user = await service.add_user(s, body.username, body.password, body.role, body.full_name, now)
        await _audit(s, actor, "user.create", user.id, {"username": user.username, "role": user.role})
        return _user_out(user, 0, now)

    return await _run(request, work)


@router.patch("/users/{user_id}")
async def update_user(user_id: UserId, body: UserPatch, actor: AdminOnly, request: Request) -> dict:
    """Sửa họ tên, vai trò, khóa/mở tài khoản. Không tự khóa/hạ quyền mình; không bỏ admin hoạt động cuối cùng."""
    now = timeutil.now()
    changes = body.model_dump(exclude_unset=True)
    if changes.get("role") is None:
        changes.pop("role", None)
    if changes.get("is_active") is None:
        changes.pop("is_active", None)

    async def work(s):
        user, diff = await service.update_user(s, actor.user.id, user_id, changes, now)
        if diff:
            await _audit(s, actor, "user.update", user.id, diff)
        return _user_out(user, (await repository.active_session_counts(s, now)).get(user.id, 0), now)

    return await _run(request, work)


@router.delete("/users/{user_id}", status_code=204)
async def delete_user(user_id: UserId, actor: AdminOnly, request: Request) -> None:
    """Xóa tài khoản; nhật ký thao tác của người đó giữ lại."""
    now = timeutil.now()

    async def work(s):
        user = await service.delete_user(s, actor.user.id, user_id, now)
        await _audit(s, actor, "user.delete", user_id, {"username": user.username, "role": user.role})

    await _run(request, work)


@router.post("/users/{user_id}/reset-password")
async def reset_password(user_id: UserId, body: PasswordIn, actor: AdminOnly, request: Request) -> dict:
    """Đặt mật khẩu mới cho người dùng; mọi phiên của người đó bị thu hồi."""
    now = timeutil.now()

    async def work(s):
        user = await service.reset_password(s, user_id, body.new_password, now)
        await _audit(s, actor, "user.reset_password", user.id, {"sessions_revoked": True})
        return {"ok": True}

    return await _run(request, work)


@router.get("/users/{user_id}/sessions", response_model=list[SessionOut])
async def user_sessions(user_id: UserId, actor: AdminOnly, request: Request) -> list[SessionOut]:
    """Các phiên còn hiệu lực của một người dùng (R20)."""
    now = timeutil.now()

    async def work(s):
        if await repository.get_user(s, user_id) is None:
            raise UserAdminError("USER_NOT_FOUND", 404)
        return await service.list_sessions(s, user_id, now)

    items = await _run(request, work)
    return [SessionOut(sid=x.id, created_at=x.created_at, last_seen_at=x.last_seen_at, expires_at=x.expires_at,
                       user_agent=x.user_agent, ip=str(x.ip) if x.ip else None, current=x.id == actor.session.id)
            for x in items]  # fmt: skip


@router.delete("/users/{user_id}/sessions/{sid}")
async def revoke_user_session(user_id: UserId, sid: uuid.UUID, actor: AdminOnly, request: Request) -> dict:
    """Thu hồi một phiên của người dùng (phiên không thuộc người đó → 404)."""
    now = timeutil.now()

    async def work(s):
        found = await repository.session_with_user(s, sid)
        if found is None or found[0].user_id != user_id or not await service.revoke_session(s, sid, "admin", now):
            raise UserAdminError("SESSION_NOT_FOUND", 404)
        await _audit(s, actor, "user.revoke_session", user_id, {"sid": str(sid)})
        return {"ok": True}

    return await _run(request, work)


async def _run(request: Request, work):
    """Chạy trong một transaction; lỗi nghiệp vụ → AppError có thông điệp theo ngôn ngữ."""
    try:
        return await run_in_transaction(work)
    except UserAdminError as exc:
        raise AppError(exc.code, exc.status, t(f"errors.{exc.code}", lang_of(request))) from None


async def _audit(s, actor, action: str, user_id: int, changes: dict) -> None:
    await audit.record(s, action, user_id=actor.user.id, username=actor.user.username, entity_type="user",
                       entity_id=user_id, changes=changes, ip=actor.ip)  # fmt: skip


def _user_out(u: User, sessions: int, now) -> dict:
    locked = u.locked_until is not None and u.locked_until > now
    return {"id": u.id, "username": u.username, "full_name": u.full_name, "role": u.role, "is_active": u.is_active,
            "last_login_at": timeutil.iso_local(u.last_login_at) if u.last_login_at else None,
            "locked_until": timeutil.iso_local(u.locked_until) if locked else None,
            "password_changed_at": timeutil.iso_local(u.password_changed_at), "active_sessions": sessions}  # fmt: skip
