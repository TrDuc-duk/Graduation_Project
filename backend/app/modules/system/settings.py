"""Cấu hình sửa trên Admin (`app_settings`, backend_design 15.2, A8): kiểm tra từng khóa, ghi kèm người sửa.

Các khóa thuộc phần dự báo (AI) chỉ xem, chưa cho sửa (quyết định 04/11/2026).
"""

import json
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import locks, settings_store
from app.modules.devices import service as devices


@dataclass(frozen=True)
class Spec:
    """Ràng buộc của một khóa: nhóm hiển thị, kiểu, khoảng giá trị, có sửa được không."""

    group: str  # public | devices | quality | limits | telegram | system | forecast
    kind: str  # int | float | bool | choice | station | readonly
    lo: float | None = None
    hi: float | None = None
    choices: tuple[str, ...] = field(default_factory=tuple)

    @property
    def editable(self) -> bool:
        return self.kind != "readonly"


SPECS: dict[str, Spec] = {
    "default_station_id": Spec("public", "station"),
    "gateway_offline_after_s": Spec("devices", "int", 300, 86_400),
    "default_node_offline_after_s": Spec("devices", "int", 600, 7 * 86_400),
    "address_quarantine_days": Spec("devices", "int", 0, 365),
    "gateway_flush_interval_s": Spec("devices", "int", 5, 3600),
    "gateway_heartbeat_interval_s": Spec("devices", "int", 30, 3600),
    "hourly_min_samples": Spec("quality", "int", 1, 3600),
    "hour_close_grace_s": Spec("quality", "int", 0, 3600),
    "stale_gap_factor": Spec("quality", "float", 1, 10),
    "stale_send_tolerance_s": Spec("quality", "int", 0, 3600),
    "max_msg_gap": Spec("quality", "int", 1, 127),
    "interval_max_iqr_ratio": Spec("quality", "float", 0.01, 2),
    "pm_spike_delta": Spec("quality", "float", 1, 1000),
    "telemetry_gateway_limit_per_min": Spec("limits", "int", 1, 100_000),
    "telemetry_ip_error_limit_per_min": Spec("limits", "int", 1, 100_000),
    "telemetry_global_limit_per_min": Spec("limits", "int", 1, 1_000_000),
    "sse_max_per_ip": Spec("limits", "int", 1, 10_000),
    "sse_max_per_admin": Spec("limits", "int", 1, 1000),
    "sse_max_total": Spec("limits", "int", 1, 100_000),
    "sse_queue_size": Spec("limits", "int", 10, 10_000),
    "refresh_grace_s": Spec("limits", "int", 0, 300),
    "telegram_enabled": Spec("telegram", "bool"),
    "telegram_min_severity": Spec("telegram", "choice", choices=("info", "warning", "critical")),
    "disk_warn_pct": Spec("system", "int", 1, 99),
    "disk_critical_pct": Spec("system", "int", 1, 100),
    # Phần dự báo (AI): chỉ xem
    "public_horizons": Spec("forecast", "readonly"),
    "forecast_confidence": Spec("forecast", "readonly"),
    "forecast_catchup_max_hours": Spec("forecast", "readonly"),
    "forecast_late_after_s": Spec("forecast", "readonly"),
    "forecast_stale_max_h": Spec("forecast", "readonly"),
    "forecast_max_attempts": Spec("forecast", "readonly"),
}


async def list_settings(session: AsyncSession) -> list[dict]:
    """Mọi khóa với giá trị hiện hành, mặc định, nhóm, có sửa được không, lần sửa gần nhất."""
    rows = {
        r.key: r
        for r in (
            await session.execute(
                text(
                    "SELECT s.key, s.value, s.updated_at, u.username FROM app_settings s "
                    "LEFT JOIN users u ON u.id = s.updated_by"
                )
            )
        ).all()
    }
    out = []
    for key, default in settings_store.DEFAULTS.items():
        spec = SPECS.get(key, Spec("system", "readonly"))
        row = rows.get(key)
        out.append({
            "key": key, "value": row.value if row else default, "default": default, "group": spec.group,
            "editable": spec.editable, "kind": spec.kind, "min": spec.lo, "max": spec.hi, "choices": list(spec.choices),
            "updated_at": row.updated_at if row else None, "updated_by": row.username if row else None,
        })  # fmt: skip
    return out


async def lock_current(session: AsyncSession) -> dict[str, Any]:
    """Giữ khóa sửa cấu hình đến hết transaction rồi đọc giá trị hiện hành thẳng từ DB (không qua cache 30 giây).

    Dùng ở đầu mọi lần sửa: kiểm tra ràng buộc giữa các khóa và giá trị `old` trong nhật ký đều dựa trên DB thật.
    """
    await locks.settings_lock(session)
    rows = (await session.execute(text("SELECT key, value FROM app_settings"))).all()
    return {**settings_store.DEFAULTS, **{r.key: r.value for r in rows}}


async def validate(session: AsyncSession, values: dict[str, Any], current: dict[str, Any]) -> dict[str, str]:
    """Lỗi theo khóa (rỗng = hợp lệ): khóa lạ, khóa chỉ xem, sai kiểu/khoảng, trạm mặc định không công khai,
    ngưỡng ổ đĩa cảnh báo phải nhỏ hơn ngưỡng nghiêm trọng. `current` là kết quả của `lock_current`."""
    errors: dict[str, str] = {}
    for key, value in values.items():
        spec = SPECS.get(key)
        if spec is None:
            errors[key] = "Khóa cấu hình không tồn tại"
        elif not spec.editable:
            errors[key] = "Khóa thuộc phần dự báo, hiện chỉ xem"
        elif (message := await _check(session, spec, value)) is not None:
            errors[key] = message
    merged = {k: values.get(k, current[k]) for k in ("disk_warn_pct", "disk_critical_pct")}
    if not errors and merged["disk_warn_pct"] >= merged["disk_critical_pct"]:
        errors["disk_warn_pct"] = "Ngưỡng cảnh báo phải nhỏ hơn ngưỡng nghiêm trọng"
    return errors


async def save(session: AsyncSession, values: dict[str, Any], user_id: int, current: dict[str, Any]) -> dict[str, dict]:
    """Ghi các khóa đã kiểm tra; trả thay đổi {khóa: {old, new}} (bỏ khóa không đổi giá trị so với DB)."""
    changes = {}
    for key, value in values.items():
        if SPECS[key].kind == "int":
            value = int(value)  # 30.0 → 30
        old = current[key]
        if old == value:
            continue
        changes[key] = {"old": old, "new": value}
        await session.execute(
            text(
                "INSERT INTO app_settings (key, value, updated_by, updated_at) "
                "VALUES (:k, CAST(:v AS jsonb), :u, now()) "
                "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, "
                "updated_at = now()"
            ),
            {"k": key, "v": _json(value), "u": user_id},
        )
    return changes


async def _check(session: AsyncSession, spec: Spec, value: Any) -> str | None:
    """Kiểm tra một giá trị theo ràng buộc của khóa."""
    if spec.kind == "bool":
        return None if isinstance(value, bool) else "Phải là bật/tắt"
    if spec.kind == "choice":
        return None if value in spec.choices else f"Phải là một trong {', '.join(spec.choices)}"
    if spec.kind == "station":
        if value is None:
            return None
        codes = {n.station_code for n in await devices.list_public_nodes(session)}
        return None if isinstance(value, str) and value in codes else "Phải là mã trạm đang công khai (vd ST001)"
    numeric = isinstance(value, int | float) and not isinstance(value, bool)
    if not numeric or (spec.kind == "int" and not float(value).is_integer()):
        return "Phải là số nguyên" if spec.kind == "int" else "Phải là số"
    if not spec.lo <= value <= spec.hi:
        return f"Trong khoảng {spec.lo:g}–{spec.hi:g}"
    return None


def _json(value: Any) -> str:
    return json.dumps(value)
