"""Kiểm thử schema migration 0009_alerts (database_design 5.6, 13)."""

import json

import pytest
from alembic import command
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.modules.alerts.rules import DEFAULT_RULES
from tests.conftest import alembic_config, truncate_all

ALERT_TABLES = {"alert_rules", "alerts", "alert_states", "alert_events", "notifications"}


def _tables(engine) -> set[str]:
    with engine.connect() as conn:
        return set(conn.scalars(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).all())


def _rules(engine) -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT name, kind, metric, basis, operator, levels, severity FROM alert_rules ORDER BY id")
        ).all()
    return [dict(r._mapping) for r in rows]


@pytest.fixture
def node(migrated):
    """DB sạch có node 1."""
    truncate_all(migrated)
    with migrated.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO nodes (station_code, lora_network_id, lora_addr, name, registered_via) "
                "VALUES ('ST001', 1, 1, 'n', 'admin')"
            )
        )
        conn.execute(
            text("INSERT INTO alert_rules (name, kind, severity) VALUES ('offline', 'node_offline', 'warning')")
        )
    yield migrated
    truncate_all(migrated)


def test_downgrade_to_0008_drops_alert_tables_and_upgrade_seeds_rules(migrated):
    cfg = alembic_config()
    truncate_all(migrated)
    command.downgrade(cfg, "0008_forecast")
    assert not _tables(migrated) & ALERT_TABLES
    command.upgrade(cfg, "head")
    assert _tables(migrated) >= ALERT_TABLES
    assert _rules(migrated) == DEFAULT_RULES  # migration ghi cứng đúng quy tắc mặc định của code (trừ `forecast`)
    truncate_all(migrated)


def test_threshold_rule_needs_metric_basis_operator_levels(node):
    with pytest.raises(IntegrityError), node.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO alert_rules (name, kind, metric, basis, operator) "
                "VALUES ('x', 'threshold', 'aqi', 'hourly', '>')"
            )
        )  # thiếu levels
    with pytest.raises(IntegrityError), node.begin() as conn:
        conn.execute(text("INSERT INTO alert_rules (name, kind) VALUES ('x', 'battery_low')"))  # thiếu severity
    with node.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO alert_rules (name, kind, metric, basis, operator, levels) "
                "VALUES ('x', 'threshold', 'pm25', 'sample', '>', CAST(:lv AS jsonb))"
            ),
            {"lv": json.dumps([{"severity": "critical", "threshold": 250, "clear_threshold": 150}])},
        )


def _alert_sql(status: str = "open") -> str:
    return (
        "INSERT INTO alerts (rule_id, kind, severity, peak_severity, subject_type, node_id, message, opened_at, "
        f"last_triggered_at, status) VALUES (1, 'node_offline', 'warning', 'warning', 'node', 1, 'm', now(), now(), "
        f"'{status}') RETURNING id, subject_key"
    )


def test_one_active_alert_per_rule_and_subject(node):
    with node.begin() as conn:
        row = conn.execute(text(_alert_sql())).one()
    assert row.subject_key == "node:1"  # cột sinh
    with pytest.raises(IntegrityError), node.begin() as conn:
        conn.execute(text(_alert_sql("acknowledged")))  # vẫn đang hoạt động → trùng
    with node.begin() as conn:
        conn.execute(text("UPDATE alerts SET status = 'resolved'"))
        conn.execute(text(_alert_sql()))  # đã đóng thì mở được sự cố mới


def test_subject_must_match_its_column(node):
    with pytest.raises(IntegrityError), node.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO alerts (kind, severity, peak_severity, subject_type, gateway_id, message, opened_at, "
                "last_triggered_at) VALUES ('x', 'warning', 'warning', 'node', NULL, 'm', now(), now())"
            )
        )


def test_one_notification_per_event_and_channel(node):
    with node.begin() as conn:
        alert_id = conn.execute(text(_alert_sql())).one().id
        event_id = conn.scalar(
            text(
                "INSERT INTO alert_events (alert_id, rule_id, subject_key, event, occurred_at) "
                "VALUES (:a, 1, 'node:1', 'opened', now()) RETURNING id"
            ),
            {"a": alert_id},
        )
        conn.execute(text("INSERT INTO notifications (alert_event_id, channel, message) VALUES (:e, 'telegram', 'm')"),
                     {"e": event_id})  # fmt: skip
    with pytest.raises(IntegrityError), node.begin() as conn:
        conn.execute(text("INSERT INTO notifications (alert_event_id, channel, message) VALUES (:e, 'telegram', 'm')"),
                     {"e": event_id})  # fmt: skip
    with node.begin() as conn:  # xóa cảnh báo kéo theo lịch sử và tin
        conn.execute(text("DELETE FROM alerts"))
        assert conn.scalar(text("SELECT count(*) FROM notifications")) == 0


def test_alert_foreign_keys_with_index(migrated):
    """FK dùng để tra theo cha có index với cột FK đứng đầu (database_design 13)."""
    expected = {("alerts", "rule_id"), ("alerts", "node_id"), ("alerts", "gateway_id"), ("alert_states", "rule_id"),
                ("alert_events", "alert_id"), ("notifications", "alert_event_id")}  # fmt: skip
    with migrated.connect() as conn:
        indexed = set(
            conn.execute(
                text(
                    """
                    SELECT c.conrelid::regclass::text, a.attname
                    FROM pg_constraint c
                    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
                    WHERE c.contype = 'f'
                      AND c.conrelid::regclass::text IN ('alerts','alert_states','alert_events','notifications')
                      AND EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
                    """
                )
            ).all()
        )
    assert expected <= indexed
