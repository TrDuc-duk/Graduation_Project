"""Dữ liệu mẫu cho E2E frontend (Playwright) trên DB **test** — xóa sạch DB rồi tạo lại.

    DATABASE_URL=…/aqi_test MIGRATION_DATABASE_URL=…/aqi_test python -m scripts.e2e_seed

- Chỉ chạy khi tên DB kết thúc bằng `_test` (hoặc ALLOW_TEST_DB_WIPE=1 cho DB tạm của CI), như fixture của pytest:
  không bao giờ xóa DB `aqi` đang nhận telemetry thật.
- ST001 "Trạm Bách Khoa": trạm thật, số đo 5 phút/lần trong 26 giờ qua (giờ đã đóng có AQI giờ).
- ST002: node đang hoạt động nhưng chưa có tọa độ — không được hiện ở trang công khai.
- Có E2E_ADMIN_PASSWORD (mật khẩu chỉ dùng cho test): tài khoản `e2e_admin` (admin), `e2e_operator` (operator),
  `e2e_locktest` (để thử khóa sau 5 lần sai mà không khóa tài khoản dùng cho test khác).
- ST003 "Mô phỏng Hồ Tây": trạm mô phỏng, 120 giờ từ `ml/data/dataset.csv` dời tới giờ đóng mới nhất; có model
  (MODEL_DIR) thì chạy một lần dự báo tay để có dự báo hiện hành.
- Quy tắc cảnh báo mặc định và một cảnh báo "Pin yếu" đang mở ở ST002 (pin 12 %) cho E2E trang Cảnh báo.
"""

import asyncio
import math
import os
import sys
from datetime import timedelta

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from src.config import DATA_PATH

from app.core import timeutil
from app.core.config import get_settings
from app.core.db import get_engine, run_in_transaction
from app.core.timeutil import floor_hour, to_local
from app.modules.alerts import service as alerts
from app.modules.auth import service as auth
from app.modules.devices import admin as devices_admin
from app.modules.devices import service as devices
from app.modules.devices.models import Gateway
from app.modules.forecast import service as forecast
from app.modules.hourly import service as hourly
from app.modules.ingest.normalize import instant_aqi
from app.modules.mlruntime.registry import registry
from app.modules.telemetry import repository as telemetry_repo
from scripts.import_hourly_csv import read_hours

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GATEWAY = "GW_E2E"
STEP = timedelta(minutes=5)
WHO = devices_admin.Who(user_id=None, username="e2e_seed", ip=None)


def reset_database() -> None:
    """Từ chối DB không phải *_test; migrate tới head rồi xóa dữ liệu mọi bảng (giữ mạng LoRa 'default')."""
    url = get_settings().migration_database_url
    engine = create_engine(url)
    name = engine.url.database or ""
    if not name.endswith("_test") and os.environ.get("ALLOW_TEST_DB_WIPE") != "1":
        sys.exit(f"Từ chối seed DB '{name}': script xóa dữ liệu, chỉ chạy trên DB *_test.")
    command.upgrade(Config(os.path.join(BACKEND, "alembic.ini")), "head")
    with engine.begin() as conn:
        tables = conn.scalars(
            text(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' "
                "AND tablename NOT IN ('alembic_version', 'spatial_ref_sys')"
            )
        ).all()
        conn.execute(text(f"TRUNCATE {', '.join(tables)} RESTART IDENTITY CASCADE"))
        conn.execute(text("INSERT INTO lora_networks (code, name) VALUES ('default', 'Mạng mặc định')"))
        conn.execute(text("ALTER SEQUENCE station_code_seq RESTART"))
    engine.dispose()


def reading(i: int, at, node_id: int) -> dict:
    """Một số đo thô tin cậy dạng sóng (PM tăng giảm theo giờ trong ngày) để biểu đồ có hình dạng thật."""
    hour = to_local(at).hour + to_local(at).minute / 60
    pm25 = round(28 + 22 * math.sin((hour - 8) / 24 * 2 * math.pi) + (i % 7) * 0.6, 1)
    pm10 = round(pm25 * 1.35 + 4, 1)
    return {
        "node_id": node_id, "measured_at": at, "received_at": at, "trusted_at": at, "gateway_id": GATEWAY,
        "seq": 0, "msg_id": i % 256, "time_source": "received", "payload_hash": 10_000 + i, "qc_flags": 0,
        "pm25": pm25, "pm10": pm10, "co2": 620 + (i % 40) * 5, "tvoc": 90 + (i % 25) * 3,
        "temperature": round(29 + 3 * math.sin((hour - 14) / 24 * 2 * math.pi), 1), "humidity": 68.0,
        "battery_pct": 88, "aqi_instant": instant_aqi(pm25, pm10),
    }  # fmt: skip


async def seed(now) -> dict:
    """Tạo ba trạm và dữ liệu của chúng; trả tóm tắt để in ra."""
    t = await hourly.latest_closable_hour(now)

    async def stations(s):
        network = await devices.default_network_id(s)
        s.add(Gateway(id=GATEWAY, lora_network_id=network, name="Gateway E2E", status="active",
                      registered_via="admin", approved_at=now))  # fmt: skip
        await s.flush()
        real = await devices_admin.create_node(
            s, WHO, network, 1, {"name": "Trạm Bách Khoa", "district": "Hai Bà Trưng", "expected_interval_s": 300,
                                 "interval_locked": True}, 21.0055, 105.8433, now)  # fmt: skip
        hidden = await devices_admin.create_node(s, WHO, network, 2, {"name": "Trạm chưa có tọa độ"}, None, None, now)
        hidden.battery_pct = 12
        sim = await devices.create_simulated_node(s, "Mô phỏng Hồ Tây", 21.0545, 105.8205, "Tây Hồ")
        rows = [reading(i, now - STEP * i, real.id) for i in range(26 * 12, -1, -1)]
        await telemetry_repo.insert_measurements(s, rows)
        devices.apply_node_observation(
            real, devices.NodeObservation(gateway_id=GATEWAY, heard_at=now, seen_at=now, measurement_at=now,
                                          battery_pct=88, data_received_at=rows[0]["received_at"]),
        )  # fmt: skip
        await hourly.import_hours(s, sim, read_hours(DATA_PATH, 120, to_local(t).strftime("%Y-%m-%d %H:00")), now)
        return real.id, hidden.id, sim.id

    real, hidden, sim = await run_in_transaction(stations)
    password = os.environ.get("E2E_ADMIN_PASSWORD")
    if password:
        for name, role in (("e2e_admin", "admin"), ("e2e_operator", "operator"), ("e2e_locktest", "operator")):
            await run_in_transaction(lambda s, n=name, r=role: auth.create_user(s, n, password, r, None, now))
    for h in range(26, -1, -1):  # đóng các giờ đã qua của trạm thật (như bước 1 của đường ống giờ)
        await hourly.close_hour(t - timedelta(hours=h), now)
    await run_in_transaction(alerts.seed_default_rules)
    await run_in_transaction(lambda s: alerts.evaluate_node(s, hidden, now))  # pin 12 % → cảnh báo "Pin yếu"
    await registry.rescan()
    status = await forecast.run_node(sim, t, now, trigger="manual") if registry.current() else "no_model"
    return {"real": real, "hidden": hidden, "simulated": sim, "input_hour": to_local(t).isoformat(), "forecast": status}


async def main() -> None:
    reset_database()
    now = floor_hour(timeutil.now()) + timedelta(minutes=(timeutil.now().minute // 5) * 5)
    try:
        print(await seed(now))
    finally:
        await get_engine().dispose()


if __name__ == "__main__":
    asyncio.run(main())
