"""Job nền chạy bằng APScheduler (backend_design 10).

Mỗi lần chạy job: giữ khóa job (không chạy chồng giữa các tiến trình), ghi `job_runs` ok/error/skipped.
"""

import json
import logging
import os
import socket
from collections.abc import Awaitable, Callable

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy import text

from app.core.db import run_in_transaction
from app.core.locks import job_lock

log = logging.getLogger(__name__)

JobFn = Callable[[], Awaitable[dict | None]]

PROCESS_ID = f"{socket.gethostname()}:{os.getpid()}"

scheduler = AsyncIOScheduler(timezone="Asia/Ho_Chi_Minh")


def add_job(name: str, fn: JobFn, *, log_runs: bool = True, **trigger: object) -> None:
    """Đăng ký job theo lịch, ví dụ add_job("interval_stats", fn, trigger="interval", hours=1).

    log_runs=False cho job chạy dày (outbox mỗi 5 giây) để không lấp đầy job_runs; lỗi vẫn được ghi.
    """
    scheduler.add_job(run_job, args=[name, fn, log_runs], id=name, max_instances=1, coalesce=True, **trigger)


async def run_job(name: str, fn: JobFn, log_runs: bool = True) -> str:
    """Chạy một lần job có khóa; trả trạng thái 'ok' | 'error' | 'skipped'."""
    async with job_lock(name) as got:
        if not got:
            if log_runs:
                await _log_run(name, "skipped")
            return "skipped"
        try:
            stats = await fn()
        except Exception as exc:  # noqa: BLE001 — job lỗi không được làm chết scheduler
            log.exception("Job %s lỗi", name)
            await _log_run(name, "error", error=repr(exc))
            return "error"
        if log_runs:
            await _log_run(name, "ok", stats=stats)
        return "ok"


async def _log_run(name: str, status: str, stats: dict | None = None, error: str | None = None) -> None:
    """Ghi một dòng job_runs đã kết thúc."""
    await run_in_transaction(
        lambda s: s.execute(
            text(
                "INSERT INTO job_runs (job, process_id, finished_at, status, stats, error) "
                "VALUES (:job, :pid, now(), :status, CAST(:stats AS jsonb), :error)"
            ),
            {
                "job": name,
                "pid": PROCESS_ID,
                "status": status,
                "stats": json.dumps(stats) if stats else None,
                "error": error,
            },
        )
    )


async def search_runs(session, job: str | None, status: str | None, offset: int, limit: int) -> tuple[list, int]:
    """Lịch sử `job_runs` lọc theo tên job/trạng thái, mới → cũ."""
    where, params = ["true"], {"o": offset, "n": limit}
    if job:
        where.append("job = :j")
        params["j"] = job
    if status:
        where.append("status = :s")
        params["s"] = status
    cond = " AND ".join(where)
    total = await session.scalar(text(f"SELECT count(*) FROM job_runs WHERE {cond}"), params)
    rows = await session.execute(
        text(
            "SELECT id, job, process_id, started_at, finished_at, status, stats, error FROM job_runs "
            f"WHERE {cond} ORDER BY started_at DESC, id DESC OFFSET :o LIMIT :n"
        ),
        params,
    )
    return list(rows.all()), total or 0


async def last_runs(session) -> list:
    """Lần chạy gần nhất của từng job (kèm lần `ok` gần nhất) cho trang sức khỏe."""
    rows = await session.execute(
        text(
            "SELECT DISTINCT ON (job) job, status, finished_at, error, "
            "(SELECT max(finished_at) FROM job_runs o WHERE o.job = j.job AND o.status = 'ok') AS last_ok_at "
            "FROM job_runs j ORDER BY job, started_at DESC"
        )
    )
    return list(rows.all())


async def timescale_jobs(session) -> list:
    """Job của TimescaleDB (nén, retention) và lần chạy gần nhất (`timescaledb_information.job_stats`)."""
    rows = await session.execute(
        text(
            "SELECT j.job_id, j.application_name, j.hypertable_name, s.last_run_status, s.last_run_started_at, "
            "s.next_start, s.total_runs, s.total_failures FROM timescaledb_information.jobs j "
            "LEFT JOIN timescaledb_information.job_stats s USING (job_id) ORDER BY j.job_id"
        )
    )
    return list(rows.all())
