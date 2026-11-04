"""Cảnh báo và thông báo: alert_rules, alerts, alert_states, alert_events, notifications (database_design 5.6).

Thiết kế đánh số `0006`; đổi thành 0009 theo thứ tự làm (quyết định 04/11/2026). DDL theo §5.6.
Seed quy tắc mặc định backend_design 9.2, trừ quy tắc dự báo (kind `forecast`, phần AI làm sau — quyết định 04/11).
Quy tắc ghi cứng ở đây (không import code ứng dụng); test đối chiếu với `alerts.rules.DEFAULT_RULES`.

Revision ID: 0009_alerts
Revises: 0008_forecast
"""

import json

import sqlalchemy as sa
from alembic import op

revision = "0009_alerts"
down_revision = "0008_forecast"
branch_labels = None
depends_on = None

# (name, kind, metric, basis, operator, levels, severity)
RULES: list[tuple] = [
    ("AQI giờ", "threshold", "aqi", "hourly", ">=",
     [{"severity": "warning", "threshold": 151, "clear_threshold": 141},
      {"severity": "critical", "threshold": 201, "clear_threshold": 191}], None),
    ("Bụi mịn tăng đột biến", "threshold", "pm25", "sample", ">",
     [{"severity": "critical", "threshold": 250, "clear_threshold": 150}], None),
    ("Node mất kết nối", "node_offline", None, None, None, [], "warning"),
    ("Gateway mất kết nối", "gateway_offline", None, None, None, [], "critical"),
    ("Pin yếu", "battery_low", None, None, None, [], "warning"),
    ("Cảm biến lỗi", "sensor_error", None, None, None, [], "warning"),
]  # fmt: skip


def upgrade() -> None:
    op.execute("""
    CREATE TABLE alert_rules (
      id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name             text NOT NULL,
      kind             text NOT NULL CHECK (kind IN
                       ('threshold','node_offline','gateway_offline','battery_low','sensor_error','forecast')),
      metric           text CHECK (metric IN ('aqi','pm25','pm10','co2','tvoc','temperature','humidity')),
      basis            text CHECK (basis IN ('sample','hourly','forecast')),
      operator         text CHECK (operator IN ('>','>=','<','<=')),
      levels           jsonb NOT NULL DEFAULT '[]',
      severity         text CHECK (severity IN ('info','warning','critical')),
      max_horizon_h    smallint,
      node_id          integer REFERENCES nodes(id) ON DELETE CASCADE,
      enabled          boolean NOT NULL DEFAULT true,
      created_at       timestamptz NOT NULL DEFAULT now(),
      updated_at       timestamptz NOT NULL DEFAULT now(),
      CHECK (kind NOT IN ('threshold','forecast')
             OR (metric IS NOT NULL AND basis IS NOT NULL AND operator IS NOT NULL
                 AND jsonb_array_length(levels) >= 1)),
      CHECK (kind IN ('threshold','forecast') OR severity IS NOT NULL)
    );

    CREATE TABLE alerts (
      id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      rule_id            integer REFERENCES alert_rules(id) ON DELETE SET NULL,
      kind               text NOT NULL,
      severity           text NOT NULL CHECK (severity IN ('info','warning','critical')),
      peak_severity      text NOT NULL CHECK (peak_severity IN ('info','warning','critical')),
      subject_type       text NOT NULL CHECK (subject_type IN ('node','gateway')),
      node_id            integer REFERENCES nodes(id),
      gateway_id         text REFERENCES gateways(id),
      subject_key        text GENERATED ALWAYS AS (subject_type || ':' || coalesce(node_id::text, gateway_id)) STORED,
      metric             text,
      first_value        double precision,
      peak_value         double precision,
      last_value         double precision,
      status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved')),
      message            text NOT NULL,
      opened_at          timestamptz NOT NULL,
      last_triggered_at  timestamptz NOT NULL,
      trigger_count      integer NOT NULL DEFAULT 1,
      acknowledged_at    timestamptz,
      acknowledged_by    bigint REFERENCES users(id) ON DELETE SET NULL,
      resolved_at        timestamptz,
      resolved_by        bigint REFERENCES users(id) ON DELETE SET NULL,
      resolution         text CHECK (resolution IN ('auto','manual')),
      note               text,
      CHECK ((subject_type = 'node') = (node_id IS NOT NULL)),
      CHECK ((subject_type = 'gateway') = (gateway_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX ux_alerts_active ON alerts (rule_id, subject_key) WHERE status <> 'resolved';
    CREATE INDEX ix_alerts_status_time ON alerts (status, opened_at DESC);
    CREATE INDEX ix_alerts_node        ON alerts (node_id, opened_at DESC) WHERE node_id IS NOT NULL;
    CREATE INDEX ix_alerts_gateway     ON alerts (gateway_id, opened_at DESC) WHERE gateway_id IS NOT NULL;

    CREATE TABLE alert_states (
      rule_id           integer NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
      subject_key       text NOT NULL,
      level             text CHECK (level IN ('info','warning','critical')),
      current_alert_id  bigint REFERENCES alerts(id) ON DELETE SET NULL,
      watermark_at      timestamptz NOT NULL,
      watermark_id      bigint NOT NULL DEFAULT 0,
      updated_at        timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (rule_id, subject_key)
    );

    CREATE TABLE alert_events (
      id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      alert_id     bigint REFERENCES alerts(id) ON DELETE CASCADE,
      rule_id      integer REFERENCES alert_rules(id) ON DELETE SET NULL,
      subject_key  text NOT NULL,
      event        text NOT NULL CHECK (event IN
                   ('opened','escalated','deescalated','resolved','acknowledged','late_exceedance')),
      severity     text CHECK (severity IN ('info','warning','critical')),
      value        double precision,
      occurred_at  timestamptz NOT NULL,
      recorded_at  timestamptz NOT NULL DEFAULT now(),
      details      jsonb
    );
    CREATE INDEX ix_alert_events_alert   ON alert_events (alert_id, id);
    CREATE INDEX ix_alert_events_subject ON alert_events (subject_key, occurred_at DESC);

    CREATE TABLE notifications (
      id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      alert_event_id  bigint NOT NULL REFERENCES alert_events(id) ON DELETE CASCADE,
      channel         text NOT NULL CHECK (channel IN ('telegram')),
      status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','skipped')),
      attempts        smallint NOT NULL DEFAULT 0,
      next_try_at     timestamptz NOT NULL DEFAULT now(),
      sending_at      timestamptz,
      last_error      text,
      message         text NOT NULL,
      created_at      timestamptz NOT NULL DEFAULT now(),
      sent_at         timestamptz,
      UNIQUE (alert_event_id, channel)
    );
    CREATE INDEX ix_notifications_pending ON notifications (next_try_at) WHERE status IN ('pending','sending');
    """)
    insert = sa.text(
        "INSERT INTO alert_rules (name, kind, metric, basis, operator, levels, severity) "
        "VALUES (:name, :kind, :metric, :basis, :operator, CAST(:levels AS jsonb), :severity)"
    )
    for name, kind, metric, basis, operator, levels, severity in RULES:
        op.get_bind().execute(
            insert,
            {
                "name": name,
                "kind": kind,
                "metric": metric,
                "basis": basis,
                "operator": operator,
                "levels": json.dumps(levels),
                "severity": severity,
            },
        )


def downgrade() -> None:
    op.execute("""
    DROP TABLE notifications;
    DROP TABLE alert_events;
    DROP TABLE alert_states;
    DROP TABLE alerts;
    DROP TABLE alert_rules;
    """)
