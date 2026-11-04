"""Sức khỏe hệ thống và trang Tổng quan cho Admin (backend_design 11.8, 12.4 A2/A8, database_design 10).

Chỉ đọc. Số liệu của từng module lấy qua giao diện công khai của module đó.
"""

import shutil
import time
from datetime import datetime, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import __version__
from app.core import outbox, scheduler, security_events, settings_store
from app.core.config import get_settings
from app.modules.alerts import service as alerts
from app.modules.devices import service as devices
from app.modules.forecast import admin as forecast_admin
from app.modules.hourly import service as hourly
from app.modules.mlruntime import service as mlruntime
from app.modules.mlruntime.registry import registry
from app.modules.pipeline import service as pipeline
from app.modules.telemetry import service as telemetry

STARTED = time.monotonic()  # để tính uptime của tiến trình
DAY = timedelta(hours=24)
NOT_FORECASTABLE = ("insufficient_history", "no_data", "error")


def disk_level(used_pct: float, warn: int, critical: int) -> str:
    """ok / warning (> warn %) / critical (> critical %)."""
    return "critical" if used_pct > critical else "warning" if used_pct > warn else "ok"


async def health(session: AsyncSession) -> dict:
    """DB, extension, model (SHA tiến trình này đang nạp so với DB), scheduler và job, outbox, dung lượng."""
    settings = get_settings()
    thresholds = await settings_store.get_many("disk_warn_pct", "disk_critical_pct")
    exts = {
        r.extname: r.extversion for r in await session.execute(text("SELECT extname, extversion FROM pg_extension"))
    }
    db_size = await session.scalar(text("SELECT pg_database_size(current_database())"))
    disk = shutil.disk_usage("/")
    used_pct = round(100 * disk.used / disk.total, 1)
    active_sha = await mlruntime.active_sha(session)
    loaded = registry.current()
    out_stats = await outbox.stats(session)
    return {
        "version": __version__,
        "process_id": scheduler.PROCESS_ID,
        "app_role": settings.app_role,
        "uptime_s": int(time.monotonic() - STARTED),
        "db": {"status": "ok", "server_version": await session.scalar(text("SHOW server_version")),
               "size_bytes": db_size, "extensions": {k: exts.get(k) for k in ("timescaledb", "postgis")}},
        "model": {"loaded_sha256": loaded.bundle_sha256 if loaded else None,
                  "loaded_dir": loaded.dir_name if loaded else None, "active_sha256": active_sha,
                  "in_sync": active_sha == (loaded.bundle_sha256 if loaded else None)},
        "scheduler": {"active_here": settings.scheduler_active, "running": scheduler.scheduler.running,
                      "jobs": [{"job": r.job, "status": r.status, "finished_at": r.finished_at,
                                "last_ok_at": r.last_ok_at, "error": r.error}
                               for r in await scheduler.last_runs(session)]},
        "outbox": out_stats,
        "disk": {"total_bytes": disk.total, "used_bytes": disk.used, "used_pct": used_pct,
                 "level": disk_level(used_pct, thresholds["disk_warn_pct"], thresholds["disk_critical_pct"]),
                 "warn_pct": thresholds["disk_warn_pct"], "critical_pct": thresholds["disk_critical_pct"]},
        "tables": await _table_sizes(session),
    }  # fmt: skip


async def _table_sizes(session: AsyncSession) -> list[dict]:
    """Dung lượng từng bảng (hypertable tính cả chunk) và số chunk / chunk đã nén, lớn → nhỏ."""
    rows = await session.execute(
        text(
            """
            WITH hyper AS (
              SELECT h.hypertable_name AS name, hypertable_size(format('%I.%I', h.hypertable_schema,
                     h.hypertable_name)::regclass) AS bytes,
                     (SELECT count(*) FROM timescaledb_information.chunks c
                      WHERE c.hypertable_name = h.hypertable_name) AS chunks,
                     (SELECT count(*) FROM timescaledb_information.chunks c
                      WHERE c.hypertable_name = h.hypertable_name AND c.is_compressed) AS compressed_chunks
              FROM timescaledb_information.hypertables h WHERE h.hypertable_schema = 'public'
            )
            SELECT name, bytes, chunks, compressed_chunks FROM hyper
            UNION ALL
            SELECT c.relname, pg_total_relation_size(c.oid), NULL, NULL FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname NOT IN (SELECT name FROM hyper)
              AND c.relname NOT IN ('spatial_ref_sys')
            ORDER BY bytes DESC
            """
        )
    )
    return [{"table": r.name, "bytes": r.bytes, "chunks": r.chunks, "compressed_chunks": r.compressed_chunks}
            for r in rows]  # fmt: skip


async def overview(session: AsyncSession, now: datetime) -> dict:
    """Chỉ số chính và việc cần làm (A2): thiết bị, cảnh báo đang mở theo mức, ingest/độ phủ 24 giờ, dự báo,
    sức khỏe."""
    since = now - DAY
    counts = await devices.status_counts(session)
    statuses = await forecast_admin.node_status(session)
    latest = [run for _, run in statuses if run is not None]
    not_forecastable = [(n, r) for n, r in statuses if r is not None and r.status in NOT_FORECASTABLE]
    first, last = forecast_admin.day_range(now - timedelta(days=7), now)
    week = await forecast_admin.accuracy(session, "horizon", first, last, None, None, None)
    n = sum(int(r.n) for r in week)
    n_p = sum(int(r.n_persistence) for r in week)
    pending = counts["nodes"].get("pending", 0) + counts["gateways"].get("pending", 0)
    security_warnings = await security_events.count_since(session, "warning", since)
    security_critical = await security_events.count_since(session, "critical", since)
    out_stats = await outbox.stats(session)
    progress = await pipeline.progress(session, limit=50)
    loaded = registry.current()
    open_alerts = await alerts.open_counts(session)
    todo = [
        {"kind": "critical_alerts", "count": open_alerts.get("critical", 0), "target": "/admin/alerts"},
        {"kind": "pending_devices", "count": pending, "target": "/admin/devices/pending"},
        {"kind": "sensor_error", "count": counts["sensor_error_nodes"], "target": "/admin/nodes"},
        {"kind": "battery_low", "count": counts["battery_low_nodes"], "target": "/admin/nodes"},
        {"kind": "not_forecastable", "count": len(not_forecastable), "target": "/admin/forecast"},
        {"kind": "security_warning", "count": security_warnings + security_critical, "target": "/admin/system"},
    ]
    return {
        "devices": counts,
        "alerts": {"open": sum(open_alerts.values()), "by_severity": open_alerts},
        "ingest_24h": await telemetry.ingest_stats(session, since),
        "data_24h": await hourly.coverage_stats(session, since),
        "forecast": {
            "nodes": len(statuses),
            "latest_input_hour": max((r.input_hour for r in latest), default=None),
            "latest_status": _count(r.status for r in latest),
            "not_forecastable": [
                {"node_id": n.id, "station_code": n.station_code, "status": r.status, "eta_hours": r.eta_hours}
                for n, r in not_forecastable
            ],
            "mae_7d": sum(r.mae * r.n for r in week) / n if n else None,
            "persistence_mae_7d": sum(r.persistence_mae * r.n_persistence for r in week if r.persistence_mae) / n_p
            if n_p
            else None,
            "pairs_7d": n,
        },  # fmt: skip
        "system": {
            "model_loaded": loaded is not None,
            "outbox_failed": out_stats["failed"],
            "outbox_lag_s": out_stats["lag_s"],
            "pipeline_pending_hours": len(progress["pending"]),
            "security_warning_24h": security_warnings,
            "security_critical_24h": security_critical,
        },
        "todo": [item for item in todo if item["count"]],
    }


def _count(values) -> dict:
    out: dict[str, int] = {}
    for v in values:
        out[v] = out.get(v, 0) + 1
    return out
