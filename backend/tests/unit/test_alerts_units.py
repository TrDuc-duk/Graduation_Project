"""Logic thuần của cảnh báo (backend_design 9.1–9.3): chọn mức, kiểm tra quy tắc, pin có trễ, ngưỡng offline."""

import pytest

from app.modules.alerts.rules import DEFAULT_RULES, battery_level, next_level, reached, validate_levels
from app.modules.devices.models import Node
from app.modules.devices.service import offline_after_s

AQI = DEFAULT_RULES[0]["levels"]  # warning ≥ 151 (hết < 141), critical ≥ 201 (hết < 191)


def test_example_of_design_9_1():
    """160 → mở warning; 215 → nâng critical; 195 → vẫn critical; 185 → hạ warning; 135 → đóng."""
    level = None
    seen = []
    for v in (160, 215, 195, 185, 135):
        level = next_level(AQI, ">=", level, v)
        seen.append(level)
    assert seen == ["warning", "critical", "critical", "warning", None]


@pytest.mark.parametrize(
    ("current", "value", "expected"),
    [
        (None, 150, None),  # chưa tới ngưỡng mở
        (None, 151, "warning"),
        (None, 250, "critical"),  # mở thẳng mức cao
        ("warning", 145, "warning"),  # dưới ngưỡng mở nhưng chưa dưới ngưỡng hết → giữ
        ("warning", 140, None),
        ("critical", 145, "warning"),  # hết critical, còn trong khoảng trễ của warning
        ("critical", 130, None),  # đóng thẳng
    ],
)
def test_hysteresis(current, value, expected):
    assert next_level(AQI, ">=", current, value) == expected


def test_strict_operator_and_reached():
    pm = DEFAULT_RULES[1]["levels"]  # > 250, hết < 150
    assert next_level(pm, ">", None, 250) is None
    assert next_level(pm, ">", None, 250.1) == "critical"
    assert next_level(pm, ">", "critical", 160) == "critical"
    assert reached(AQI, ">=", 205) == "critical" and reached(AQI, ">=", 100) is None


def test_battery_with_hysteresis():
    assert battery_level(None, "warning", 25) is None
    assert battery_level(None, "warning", 19) == "warning"
    assert battery_level("warning", "warning", 25) == "warning"  # chỉ hết khi ≥ 30
    assert battery_level("warning", "warning", 30) is None
    assert battery_level("warning", "warning", None) == "warning"  # không có số đo pin: giữ nguyên


@pytest.mark.parametrize(
    ("levels", "op", "error"),
    [
        (AQI, ">=", None),
        ([], ">", "Cần ít nhất một mức"),
        ([{"severity": "critical", "threshold": 201, "clear_threshold": 191},
          {"severity": "warning", "threshold": 151, "clear_threshold": 141}], ">=", "Các mức phải xếp tăng dần"),
        ([{"severity": "warning", "threshold": 151, "clear_threshold": 160}], ">=", "Ngưỡng hết không được vượt"),
        ([{"severity": "warning", "threshold": 200, "clear_threshold": 190},
          {"severity": "critical", "threshold": 150, "clear_threshold": 140}], ">=", "Ngưỡng của mức cao hơn"),
        ([{"severity": "warning", "threshold": 10, "clear_threshold": 15}], "<", None),
    ],
)  # fmt: skip
def test_validate_levels(levels, op, error):
    result = validate_levels(levels, op)
    assert (result is None) if error is None else result.startswith(error)


@pytest.mark.parametrize(
    ("cols", "expected"),
    [
        ({"interval_locked": True, "expected_interval_s": 1800}, 3900),  # 30 phút → 65 phút
        ({"interval_locked": True, "expected_interval_s": 15}, 600),  # 15 giây → tối thiểu 10 phút
        ({"interval_locked": False, "observed_interval_s": 300}, 900),
        ({"interval_locked": False}, 3900),  # chưa rõ chu kỳ → default_node_offline_after_s
        ({"interval_locked": True, "expected_interval_s": 1800, "offline_after_s": 7200}, 7200),  # Admin đặt
    ],
)
def test_node_offline_threshold(cols, expected):
    node = Node(offline_after_s=None, observed_interval_s=None, expected_interval_s=None)
    for k, v in cols.items():
        setattr(node, k, v)
    assert offline_after_s(node, 3900) == expected
