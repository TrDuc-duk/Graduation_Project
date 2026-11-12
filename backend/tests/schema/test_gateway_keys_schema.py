"""Migration 0011_gateway_keys: cột khóa riêng của Gateway, ràng buộc, hạ/nâng phiên bản."""

import pytest
from alembic import command
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.conftest import alembic_config, truncate_all

KEY_COLUMNS = {"key_version", "key_claim_hash", "key_claim_window_until", "key_claimed_at", "key_claimed_ip",
               "key_delivered_at", "key_confirmed_at", "auth_counter"}  # fmt: skip


def _columns(engine) -> set[str]:
    with engine.connect() as conn:
        sql = "SELECT column_name FROM information_schema.columns WHERE table_name = 'gateways'"
        return set(conn.scalars(text(sql)).all())


def test_downgrade_drops_and_upgrade_restores_key_columns(migrated):
    cfg = alembic_config()
    command.downgrade(cfg, "0010_fk_indexes")
    try:
        assert not KEY_COLUMNS & _columns(migrated)
    finally:
        command.upgrade(cfg, "head")
    assert _columns(migrated) >= KEY_COLUMNS


@pytest.mark.parametrize("cols", ["key_version = -1", "auth_counter = -1", "key_claim_hash = '\\x0102'::bytea"])
def test_key_columns_checks(migrated, cols):
    truncate_all(migrated)
    with migrated.begin() as conn:
        conn.execute(
            text("INSERT INTO gateways (id, lora_network_id, name, registered_via) VALUES ('GW_001', 1, 'x', 'admin')")
        )
        assert conn.scalar(text("SELECT (key_version, auth_counter) = (0, 0) FROM gateways"))
    with pytest.raises(IntegrityError), migrated.begin() as conn:
        conn.execute(text(f"UPDATE gateways SET {cols}"))
    truncate_all(migrated)
