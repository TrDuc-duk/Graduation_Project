"""Cấu hình triển khai (docker/): API trợ lý không ra Internet, bridge không làm phụ thuộc của dịch vụ khác."""

import re
from pathlib import Path

import pytest
import yaml

DOCKER = Path(__file__).resolve().parents[3] / "docker"
pytestmark = pytest.mark.skipif(not DOCKER.exists(), reason="không có thư mục docker/")


def _location(conf: str, prefix: str) -> str:
    """Thân khối `location <prefix> { ... }` (không lồng ngoặc) trong file Nginx."""
    m = re.search(r"location\s+" + re.escape(prefix) + r"\s*\{([^}]*)\}", conf)
    assert m, f"thiếu location {prefix}"
    return m.group(1)


@pytest.mark.parametrize("name", ["default.conf", "dev.conf"])
def test_nginx_blocks_assistant_api(name):
    """/api/v1/assistant/ trả 404 ngay tại Nginx, không proxy về backend (09-xiaozhi-mcp §6)."""
    body = _location((DOCKER / "nginx" / name).read_text(), "/api/v1/assistant/")
    assert "return 404" in body and "proxy_pass" not in body


@pytest.mark.parametrize("name", ["docker-compose.yml", "docker-compose.dev.yml"])
def test_bridge_is_optional_and_nothing_depends_on_it(name):
    """Bridge nằm trong profile riêng; tắt hay chết không kéo theo api/nginx/db (ingest, web, cảnh báo vẫn chạy)."""
    services = yaml.safe_load((DOCKER / name).read_text())["services"]
    bridge = services["xiaozhi-bridge"]
    if "extends" in bridge:  # bản dev kế thừa bản production: gộp lại như docker compose
        base = yaml.safe_load((DOCKER / bridge["extends"]["file"]).read_text())["services"]
        bridge = {**base[bridge["extends"]["service"]], **bridge}
    assert bridge.get("profiles") == ["xiaozhi"]
    for svc_name, svc in services.items():
        deps = svc.get("depends_on") or []
        assert "xiaozhi-bridge" not in deps, f"{svc_name} phụ thuộc bridge"
    assert "ASSISTANT_TOKEN" in str(bridge.get("environment", "")) + str(bridge.get("env_file", ""))
