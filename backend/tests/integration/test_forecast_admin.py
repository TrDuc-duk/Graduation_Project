"""API Admin model và dự báo (D4a, backend_design 8.1, 8.5, 8.7, 11.8, A6, P7)."""

import io
from datetime import date, timedelta

import pandas as pd
import pytest
from src import config as ml_config
from src.predict import predict as ml_predict

from app.core import ratelimit
from app.modules.forecast import service
from app.modules.mlruntime.registry import registry
from tests.integration.conftest import MODELS
from tests.integration.helpers import add_gateway, add_node, error_code, execute, rows, scalar
from tests.integration.test_forecast_run import NOW, T_LOCAL, T, dataset, load_hours

ADMIN = "/api/v1/admin"
pytestmark = pytest.mark.skipif(not (MODELS / "v1-no_fill").is_dir(), reason="chưa có bundle model")


@pytest.fixture
def node(db):
    add_gateway(db)
    return add_node(db, 1, expected_interval_s=3600, interval_locked=True)


def csv_bytes(hours: int = 120, end: pd.Timestamp = T_LOCAL) -> bytes:
    """Đoạn dataset.csv (đúng định dạng file gốc) kết thúc ở `end`."""
    d = dataset()
    part = d[(d["time"] > end - pd.Timedelta(hours=hours)) & (d["time"] <= end)].copy()
    part["time"] = part["time"].dt.strftime("%Y-%m-%dT%H:%M:%S")
    return part.to_csv(index=False).encode()


# ---------- model ----------


async def test_models_list_and_admin_only_actions(client, db, model, as_admin, as_operator):
    r = (await client.get(f"{ADMIN}/models", headers=as_operator)).json()
    [m] = r["items"]
    assert (m["dir_name"], m["status"], m["is_active"], m["nan_policy"]) == ("v1-no_fill", "available", True, "no_fill")
    assert r["loaded_sha256"] == m["bundle_sha256"] and len(m["horizons"]) == 24 and m["metrics"]["3"]["n_trees"]

    for path in ("/models/rescan", f"/models/{m['id']}/activate"):
        assert error_code(await client.post(f"{ADMIN}{path}", headers=as_operator)) == (403, "FORBIDDEN")
    r = await client.post(f"{ADMIN}/models/rescan", headers=as_admin)
    assert r.status_code == 200 and r.json()["errors"] == {}
    r = await client.post(f"{ADMIN}/models/{m['id']}/activate", headers=as_admin)
    assert r.status_code == 200 and r.json()["items"][0]["is_active"] is True
    assert error_code(await client.post(f"{ADMIN}/models/99/activate", headers=as_admin)) == (404, "MODEL_NOT_FOUND")
    execute(db, "UPDATE ml_models SET is_active = false, status = 'invalid'")
    assert error_code(await client.post(f"{ADMIN}/models/{m['id']}/activate", headers=as_admin)) == (
        409, "MODEL_NOT_AVAILABLE",
    )  # fmt: skip
    logs = rows(db, "SELECT action, changes FROM audit_logs WHERE entity_type = 'ml_model' ORDER BY id")
    assert [lg.action for lg in logs] == ["model.rescan", "model.activate"]
    assert logs[1].changes["active"] == {"old": m["id"], "new": m["id"]}


# ---------- lịch sử chạy, tái hiện ----------


async def test_runs_detail_and_status_table(client, db, model, node, as_operator):
    await load_hours(node, T_LOCAL, 120)
    assert await service.run_node(node, T, NOW) == "ok"
    other = add_node(db, 2)  # đang dự báo nhưng chưa chạy lần nào

    r = (await client.get(f"{ADMIN}/forecast/runs", params={"node_id": node}, headers=as_operator)).json()
    [run] = r["items"]
    assert (r["total"], run["status"], run["issue_kind"], run["input_hour"]) == (1, "ok", "on_time",
                                                                              "2026-09-22T23:00:00+07:00")  # fmt: skip
    assert (await client.get(f"{ADMIN}/forecast/runs", params={"status": "error"}, headers=as_operator)).json()[
        "total"
    ] == 0
    table = (await client.get(f"{ADMIN}/forecast/runs", params={"latest": True}, headers=as_operator)).json()
    assert [(i["node_id"], i["run"] and i["run"]["status"]) for i in table["items"]] == [(node, "ok"), (other, None)]

    d = (await client.get(f"{ADMIN}/forecast/runs/{run['id']}", headers=as_operator)).json()
    assert len(d["forecasts"]) == 24 and d["forecasts"][0]["target_hour"] == "2026-09-23T02:00:00+07:00"
    assert [a["status"] for a in d["attempts"]] == ["ok"] and len(d["input"]["history"]) == 98
    assert error_code(await client.get(f"{ADMIN}/forecast/runs/999", headers=as_operator)) == (404, "RUN_NOT_FOUND")


async def test_reproduce_matches_stored_forecasts_and_features(client, db, model, node, as_operator):
    await load_hours(node, T_LOCAL, 120)
    await service.run_node(node, T, NOW)
    run_id = scalar(db, "SELECT id FROM forecast_runs")
    r = (await client.get(f"{ADMIN}/forecast/runs/{run_id}/reproduce", headers=as_operator)).json()
    assert r["match"] is True and r["max_abs_diff"] <= 1e-9 and len(r["horizons"]) == 24
    assert r["feature_columns_match"] is True
    assert r["history"] == {"sha256_match": True, "features_max_abs_diff": 0.0, "features_match": True}

    # Feature đã lưu bị sửa → không còn trùng (phát hiện được sai lệch)
    execute(db, "UPDATE forecast_inputs SET features[1] = features[1] + 50")
    r = (await client.get(f"{ADMIN}/forecast/runs/{run_id}/reproduce", headers=as_operator)).json()
    assert r["match"] is False and r["history"]["features_match"] is False


async def test_reproduce_refuses_run_without_result(client, db, model, node, as_operator):
    await load_hours(node, T_LOCAL, 50)
    assert await service.run_node(node, T, NOW) == "insufficient_history"
    run_id = scalar(db, "SELECT id FROM forecast_runs")
    r = await client.get(f"{ADMIN}/forecast/runs/{run_id}/reproduce", headers=as_operator)
    assert error_code(r) == (409, "RUN_NOT_REPRODUCIBLE")


# ---------- chạy tay ----------


async def test_manual_run_once_per_minute_and_audited(client, db, clock, model, node, as_operator):
    await load_hours(node, T_LOCAL, 120)
    clock.at = NOW
    r = await client.post(f"{ADMIN}/forecast/run", json={"node_id": node}, headers=as_operator)
    assert r.status_code == 200
    assert r.json() == {"input_hour": "2026-09-22T23:00:00+07:00",
                        "items": [{"node_id": node, "station_code": "ST001", "status": "ok"}]}  # fmt: skip
    [run] = rows(db, "SELECT trigger, issue_kind, triggered_by, status FROM forecast_runs")
    assert (run.trigger, run.issue_kind, run.triggered_by, run.status) == ("manual", "manual", 2, "ok")
    assert error_code(await client.post(f"{ADMIN}/forecast/run", json={"node_id": node}, headers=as_operator)) == (
        429, "RATE_LIMITED",
    )  # fmt: skip
    clock.advance(minutes=1, seconds=1)
    await ratelimit.reset()  # bộ đếm tần suất dùng giờ thật: xóa để giả lập đã qua một phút
    assert (await client.post(f"{ADMIN}/forecast/run", json={"node_id": node}, headers=as_operator)).status_code == 200
    assert scalar(db, "SELECT count(*) FROM forecast_runs") == 2  # mỗi lần bấm một lần chạy mới
    assert scalar(db, "SELECT count(*) FROM audit_logs WHERE action = 'forecast.run'") == 2

    assert error_code(await client.post(f"{ADMIN}/forecast/run", json={"node_id": 99}, headers=as_operator)) == (
        404, "NODE_NOT_FOUND",
    )  # fmt: skip
    retired = add_node(db, 3, status="retired", retired_at=NOW)
    assert error_code(await client.post(f"{ADMIN}/forecast/run", json={"node_id": retired}, headers=as_operator)) == (
        409, "NODE_NOT_ACTIVE",
    )  # fmt: skip


async def test_manual_run_without_model(client, db, node, as_operator):
    registry._loaded = None
    r = await client.post(f"{ADMIN}/forecast/run", json={}, headers=as_operator)
    assert error_code(r) == (503, "MODEL_NOT_LOADED")


# ---------- dự báo từ CSV ----------


async def test_predict_csv_matches_src_predict_and_stores_nothing(client, db, model, as_operator, tmp_path):
    data = csv_bytes()
    t_str = "2026-09-22T20:00:00"
    r = await client.post(f"{ADMIN}/forecast/predict-csv", files={"file": ("d.csv", data, "text/csv")},
                          data={"t": t_str}, headers=as_operator)  # fmt: skip
    assert r.status_code == 200, r.text
    body = r.json()
    path = tmp_path / "d.csv"
    path.write_bytes(data)
    from src.data_loading import load_raw_dataset

    expected = ml_predict(load_raw_dataset(path), t=pd.Timestamp(t_str), models_dir=MODELS / "v1-no_fill")
    assert body["input_time"] == "2026-09-22T20:00:00" and len(body["items"]) == 24
    for got, want in zip(body["items"], expected["predicted_aqi"], strict=True):
        assert got["predicted_aqi"] == want  # cùng model, cùng feature: bằng nhau tuyệt đối
    assert scalar(db, "SELECT count(*) FROM forecast_runs") == 0 and scalar(db, "SELECT count(*) FROM forecasts") == 0

    latest = (await client.post(f"{ADMIN}/forecast/predict-csv", files={"file": ("d.csv", data)},
                                headers=as_operator)).json()  # fmt: skip
    assert latest["input_time"] == "2026-09-22T23:00:00"  # không có t → giờ mới nhất như `python -m src.predict`


async def test_predict_csv_rejects_bad_input(client, db, model, as_operator):
    url = f"{ADMIN}/forecast/predict-csv"
    big = b"time,AQI,pm10,pm2_5,Humidity,Temperature\n" + b"x" * (5 * 1024 * 1024 + 1)
    assert error_code(await client.post(url, files={"file": ("d.csv", big)}, headers=as_operator)) == (
        413, "FILE_TOO_LARGE",
    )  # fmt: skip
    # Không tin Content-Length: header nói nhỏ nhưng body lớn vẫn bị chặn khi đọc
    boundary = "b0undary"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"d.csv\"\r\n\r\n".encode()
            + big + f"\r\n--{boundary}--\r\n".encode())  # fmt: skip

    async def chunks():
        for i in range(0, len(body), 65536):
            yield body[i : i + 65536]

    r = await client.post(url, content=chunks(), headers={**as_operator,
                          "Content-Type": f"multipart/form-data; boundary={boundary}"})  # fmt: skip
    assert error_code(r) == (413, "FILE_TOO_LARGE")
    bad = await client.post(url, files={"file": ("d.csv", b"time,AQI\n2026-01-01,5\n")}, headers=as_operator)
    assert error_code(bad) == (422, "INVALID_CSV") and "Cột không khớp" in bad.json()["error"]["details"]["reason"]
    assert error_code(await client.post(url, json={"x": 1}, headers=as_operator)) == (422, "INVALID_CSV")
    short = await client.post(url, files={"file": ("d.csv", csv_bytes(hours=30))}, headers=as_operator)
    assert error_code(short) == (422, "INSUFFICIENT_HISTORY")
    rows_limit = b"time,AQI,pm10,pm2_5,Humidity,Temperature\n" + b"2026-01-01T00:00:00,1,1,1,1,1\n" * 20_001
    assert error_code(await client.post(url, files={"file": ("d.csv", rows_limit)}, headers=as_operator)) == (
        422, "INVALID_CSV",
    )  # fmt: skip


async def test_predict_csv_model_syncing_or_missing(client, db, model, as_operator):
    url = f"{ADMIN}/forecast/predict-csv"
    execute(db, "UPDATE ml_models SET bundle_sha256 = 'khac'")  # tiến trình khác đã kích hoạt bản khác
    r = await client.post(url, files={"file": ("d.csv", csv_bytes())}, headers=as_operator)
    assert error_code(r) == (503, "MODEL_SYNCING")
    registry._loaded = None
    r = await client.post(url, files={"file": ("d.csv", csv_bytes())}, headers=as_operator)
    assert error_code(r) == (503, "MODEL_NOT_LOADED")


def test_csv_fixture_reads_like_dataset():
    """Đoạn CSV của test đọc lại được bằng đúng hàm đọc dataset của ML."""
    from src.data_loading import load_raw_dataset

    assert len(load_raw_dataset(io.BytesIO(csv_bytes(hours=5)))) == 5 and ml_config.DATA_PATH.is_file()


# ---------- độ chính xác, so sánh ----------


def add_accuracy(db, node_id, horizon, day, kind="on_time", n=10, abs_err=50.0, sq=300.0, err=-20.0, pabs=80.0):
    execute(db, "INSERT INTO forecast_accuracy_daily (node_id, model_id, horizon_h, day, issue_kind, n, sum_abs_err, "
                "sum_sq_err, sum_err, sum_abs_err_persistence, n_persistence) "
                "VALUES (:n, 1, :h, :d, :k, :cnt, :a, :s, :e, :p, :cnt)",
            n=node_id, h=horizon, d=day, k=kind, cnt=n, a=abs_err, s=sq, e=err, p=pabs)  # fmt: skip


async def test_accuracy_groups_and_excludes_simulated(client, db, clock, model, as_operator):
    real = add_node(db, 1)
    sim = add_node(db, 2, is_simulated=True)
    add_accuracy(db, real, 3, date(2026, 10, 14))
    add_accuracy(db, real, 3, date(2026, 10, 15), n=30, abs_err=90.0, sq=500.0, err=40.0, pabs=60.0)
    add_accuracy(db, real, 6, date(2026, 10, 15), kind="catchup")  # chạy bù không công khai: không tính mặc định
    add_accuracy(db, sim, 3, date(2026, 10, 15), abs_err=999.0)
    r = (await client.get(f"{ADMIN}/forecast/accuracy", headers=as_operator)).json()
    [h3] = r["items"]
    assert (r["from_day"], r["to_day"]) == ("2026-10-08", "2026-10-15")
    assert (h3["horizon"], h3["n"], h3["n_persistence"]) == (3, 40, 40)
    assert h3["mae"] == pytest.approx(140 / 40) and h3["rmse"] == pytest.approx((800 / 40) ** 0.5)
    assert h3["bias"] == pytest.approx(20 / 40) and h3["persistence_mae"] == pytest.approx(140 / 40)
    assert h3["skill"] == pytest.approx(0.0)

    by_day = (await client.get(f"{ADMIN}/forecast/accuracy", params={"group_by": "day"}, headers=as_operator)).json()
    assert [(i["day"], i["n"]) for i in by_day["items"]] == [("2026-10-14", 10), ("2026-10-15", 30)]
    sim_only = (await client.get(f"{ADMIN}/forecast/accuracy", params={"node_id": sim}, headers=as_operator)).json()
    assert sim_only["items"][0]["mae"] == pytest.approx(99.9)  # chọn đúng trạm mô phỏng thì vẫn xem được
    catchup = (await client.get(f"{ADMIN}/forecast/accuracy", params={"issue_kind": "catchup", "group_by": "node"},
                                headers=as_operator)).json()  # fmt: skip
    assert [(i["node"], i["n"]) for i in catchup["items"]] == [(real, 10)]
    too_long = await client.get(f"{ADMIN}/forecast/accuracy", params={"from": "2024-01-01"}, headers=as_operator)
    assert error_code(too_long) == (422, "RANGE_TOO_LARGE")


async def test_compare_forecast_vs_actual(client, db, clock, model, node, as_operator):
    await load_hours(node, T_LOCAL, 120)
    await service.run_node(node, T, NOW)
    execute(db, "UPDATE forecasts SET actual_aqi = 150 WHERE horizon_h = 3")
    clock.at = T + timedelta(days=1)
    r = (await client.get(f"{ADMIN}/forecast/compare", params={"node_id": node, "horizon": 3},
                          headers=as_operator)).json()  # fmt: skip
    [p] = r["items"]
    assert (p["target_hour"], p["actual_aqi"], p["persistence_aqi"], p["issue_kind"]) == (
        "2026-09-23T02:00:00+07:00", 150, 181, "on_time",
    )  # fmt: skip
    params = {"node_id": node, "horizon": 3, "issue_kind": "catchup"}
    none = (await client.get(f"{ADMIN}/forecast/compare", params=params, headers=as_operator)).json()
    assert none["items"] == []
    assert error_code(await client.get(f"{ADMIN}/forecast/compare", params={"node_id": 99, "horizon": 3},
                                       headers=as_operator)) == (404, "NODE_NOT_FOUND")  # fmt: skip


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/models"), ("post", "/models/rescan"), ("get", "/forecast/runs"), ("get", "/forecast/runs/1"),
     ("get", "/forecast/runs/1/reproduce"), ("post", "/forecast/run"), ("post", "/forecast/predict-csv"),
     ("get", "/forecast/accuracy"), ("get", "/forecast/compare?node_id=1&horizon=3")],
)  # fmt: skip
async def test_requires_login(client, db, method, path):
    assert error_code(await getattr(client, method)(f"{ADMIN}{path}")) == (401, "UNAUTHORIZED")


async def test_predict_csv_one_at_a_time(client, db, model, as_operator):
    from app.modules.forecast import router_admin

    async with router_admin._csv_slot:  # một yêu cầu khác đang tính
        r = await client.post(f"{ADMIN}/forecast/predict-csv", files={"file": ("d.csv", csv_bytes())},
                              headers=as_operator)  # fmt: skip
    assert error_code(r) == (429, "PREDICT_BUSY")
