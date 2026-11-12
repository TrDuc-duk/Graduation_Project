"""Log không chứa bí mật thiết bị (review 07/11/2026): uvicorn che query, Nginx không ghi query."""

import logging
from pathlib import Path

import pytest

from app.core.logging import RedactQueryFilter, redact, setup_logging

NGINX = Path(__file__).resolve().parents[3] / "docker" / "nginx" / "nginx.conf"


def test_redact_sensitive_query_values():
    url = "/api/v1/provision/gateways?provision_key=REAL-KEY-1&page=2&Secret=abc&claim_token=ff"
    assert redact(url) == "/api/v1/provision/gateways?provision_key=***&page=2&Secret=***&claim_token=***"
    assert redact("/api/v1/public/stations?lang=vi") == "/api/v1/public/stations?lang=vi"


class _Collect(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record):
        self.lines.append(record.getMessage())


def test_uvicorn_access_filter_masks_path():
    setup_logging("INFO")
    access = logging.getLogger("uvicorn.access")
    assert any(isinstance(f, RedactQueryFilter) for f in access.filters)
    sink = _Collect()
    access.addHandler(sink)
    access.setLevel(logging.INFO)
    try:
        access.info('%s - "%s %s HTTP/%s" %d', "10.0.0.5", "GET", "/x?provision_key=REAL-KEY-1", "1.1", 200)
    finally:
        access.setLevel(logging.WARNING)
        access.removeHandler(sink)
    assert sink.lines == ['10.0.0.5 - "GET /x?provision_key=*** HTTP/1.1" 200']


@pytest.mark.skipif(not NGINX.exists(), reason="không có docker/nginx")
def test_nginx_access_log_has_no_query_string():
    conf = NGINX.read_text()
    assert "access_log /var/log/nginx/access.log no_query;" in conf
    fmt = conf.split("log_format no_query", 1)[1].split(";", 1)[0]
    assert "$uri" in fmt and "$request " not in fmt and "$request_uri" not in fmt and "$args" not in fmt
