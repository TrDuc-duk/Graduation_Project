"""Index cho FK (database_design 13) và migration 0010_fk_indexes."""

from alembic import command
from sqlalchemy import text

from tests.conftest import alembic_config

# 5 FK được thêm index ở 0010 (bảng lớn hoặc màn Admin tra theo cột này)
ADDED = {
    ("measurements", "gateway_id"),
    ("forecast_inputs", "model_id"),
    ("forecast_accuracy_daily", "model_id"),
    ("forecast_runs", "triggered_by"),
    ("ml_models", "activated_by"),
}
# FK cố ý không có index theo DDL thiết kế: bảng nhỏ, hoặc trỏ tới người dùng/quy tắc gần như không bị xóa.
# FK mới thêm vào schema phải có index, hoặc được ghi vào đây kèm lý do khi review.
WITHOUT_INDEX = {
    ("refresh_tokens", "replaced_by"),
    ("audit_logs", "user_id"),
    ("app_settings", "updated_by"),
    ("security_events", "user_id"),
    ("gateways", "approved_by"),
    ("nodes", "approved_by"),
    ("alert_rules", "node_id"),
    ("alerts", "acknowledged_by"),
    ("alerts", "resolved_by"),
    ("alert_states", "current_alert_id"),
    ("alert_events", "rule_id"),
}

UNINDEXED_FK_SQL = """
SELECT c.conrelid::regclass::text, a.attname
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = 'public'
WHERE c.contype = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
"""


def _unindexed(engine) -> set[tuple[str, str]]:
    with engine.connect() as conn:
        return set(conn.execute(text(UNINDEXED_FK_SQL)).all())


def test_every_fk_has_index_except_documented(migrated):
    assert _unindexed(migrated) == WITHOUT_INDEX


def test_downgrade_drops_and_upgrade_restores_fk_indexes(migrated):
    cfg = alembic_config()
    command.downgrade(cfg, "0009_alerts")
    try:
        assert _unindexed(migrated) >= ADDED
    finally:
        command.upgrade(cfg, "head")
    assert _unindexed(migrated) == WITHOUT_INDEX
