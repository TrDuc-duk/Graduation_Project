"""Index cho 5 FK còn thiếu (database_design 13: FK phải có index với cột FK đứng đầu).

`measurements` và `forecast_inputs` là hypertable nên không dùng CONCURRENTLY; TimescaleDB tạo index trên từng chunk.
Các bảng cha (`gateways`, `ml_models`, `users`) ít khi bị xóa, nhưng thiếu index thì mỗi lần xóa/kiểm FK phải quét
cả bảng con, và màn Admin tra theo Gateway/model cũng chậm.

Revision ID: 0010_fk_indexes
Revises: 0009_alerts
"""

from alembic import op

revision = "0010_fk_indexes"
down_revision = "0009_alerts"
branch_labels = None
depends_on = None

# (tên index, bảng, cột FK)
INDEXES = [
    ("ix_measurements_gateway", "measurements", "gateway_id"),
    ("ix_forecast_inputs_model", "forecast_inputs", "model_id"),
    ("ix_forecast_accuracy_daily_model", "forecast_accuracy_daily", "model_id"),
    ("ix_forecast_runs_triggered_by", "forecast_runs", "triggered_by"),
    ("ix_ml_models_activated_by", "ml_models", "activated_by"),
]


def upgrade() -> None:
    for name, table, column in INDEXES:
        op.execute(f"CREATE INDEX {name} ON {table} ({column})")


def downgrade() -> None:
    for name, _, _ in INDEXES:
        op.execute(f"DROP INDEX IF EXISTS {name}")
