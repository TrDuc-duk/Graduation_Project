"""Khóa riêng của Gateway (review 07/11/2026, quyết định 07–08/11): HMAC + bộ đếm chống phát lại.

Khóa = HKDF(GATEWAY_KEY_MASTER, gateway_id, phiên bản) nên DB chỉ giữ phiên bản, không giữ khóa.
Claim token do Gateway tự sinh, DB chỉ giữ SHA-256 của nó; khóa chỉ giao cho request mang đúng claim.

Revision ID: 0011_gateway_keys
Revises: 0010_fk_indexes
"""

from alembic import op

revision = "0011_gateway_keys"
down_revision = "0010_fk_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    ALTER TABLE gateways
      ADD COLUMN key_version            integer NOT NULL DEFAULT 0 CHECK (key_version >= 0),
      ADD COLUMN key_claim_hash         bytea CHECK (octet_length(key_claim_hash) = 32),
      ADD COLUMN key_claim_window_until timestamptz,
      ADD COLUMN key_claimed_at         timestamptz,
      ADD COLUMN key_claimed_ip         inet,
      ADD COLUMN key_delivered_at       timestamptz,
      ADD COLUMN key_confirmed_at       timestamptz,
      ADD COLUMN auth_counter           bigint NOT NULL DEFAULT 0 CHECK (auth_counter >= 0)
    """)
    op.execute("COMMENT ON COLUMN gateways.key_version IS '0 = chưa cấp khóa riêng (dùng secret chung)'")
    op.execute("COMMENT ON COLUMN gateways.key_claim_hash IS 'SHA-256 của claim token Gateway tự sinh'")
    op.execute(
        "COMMENT ON COLUMN gateways.key_confirmed_at IS 'Lần đầu nhận request ký đúng (từ đó từ chối secret chung)'"
    )
    op.execute("COMMENT ON COLUMN gateways.auth_counter IS 'Bộ đếm lớn nhất đã nhận, request sau phải lớn hơn'")


def downgrade() -> None:
    op.execute("""
    ALTER TABLE gateways
      DROP COLUMN key_version, DROP COLUMN key_claim_hash, DROP COLUMN key_claim_window_until,
      DROP COLUMN key_claimed_at, DROP COLUMN key_claimed_ip, DROP COLUMN key_delivered_at,
      DROP COLUMN key_confirmed_at, DROP COLUMN auth_counter
    """)
