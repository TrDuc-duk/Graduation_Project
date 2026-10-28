"""Script seed E2E (scripts/e2e_seed.py) xóa dữ liệu: chỉ được chạy trên DB *_test."""

import pytest

from app.core.config import get_settings
from scripts import e2e_seed


def test_refuses_non_test_database(monkeypatch):
    monkeypatch.setenv("MIGRATION_DATABASE_URL", "postgresql+psycopg://u:p@localhost:5432/aqi")
    monkeypatch.delenv("ALLOW_TEST_DB_WIPE", raising=False)
    get_settings.cache_clear()
    try:
        with pytest.raises(SystemExit, match="Từ chối seed DB 'aqi'"):
            e2e_seed.reset_database()  # dừng trước khi kết nối hay migrate
    finally:
        get_settings.cache_clear()
