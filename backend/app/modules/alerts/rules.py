"""Logic thuần (không DB) của quy tắc cảnh báo: so ngưỡng, chọn mức kế tiếp theo bảng backend_design 9.1."""

from typing import Any

SEVERITIES = ("info", "warning", "critical")

# Quy tắc mặc định backend_design 9.2 (trừ `forecast`, phần AI làm sau). Migration 0009 ghi cứng đúng danh sách này.
DEFAULT_RULES: list[dict[str, Any]] = [
    {"name": "AQI giờ", "kind": "threshold", "metric": "aqi", "basis": "hourly", "operator": ">=",
     "levels": [{"severity": "warning", "threshold": 151, "clear_threshold": 141},
                {"severity": "critical", "threshold": 201, "clear_threshold": 191}], "severity": None},
    {"name": "Bụi mịn tăng đột biến", "kind": "threshold", "metric": "pm25", "basis": "sample", "operator": ">",
     "levels": [{"severity": "critical", "threshold": 250, "clear_threshold": 150}], "severity": None},
    {"name": "Node mất kết nối", "kind": "node_offline", "metric": None, "basis": None, "operator": None,
     "levels": [], "severity": "warning"},
    {"name": "Gateway mất kết nối", "kind": "gateway_offline", "metric": None, "basis": None, "operator": None,
     "levels": [], "severity": "critical"},
    {"name": "Pin yếu", "kind": "battery_low", "metric": None, "basis": None, "operator": None,
     "levels": [], "severity": "warning"},
    {"name": "Cảm biến lỗi", "kind": "sensor_error", "metric": None, "basis": None, "operator": None,
     "levels": [], "severity": "warning"},
]  # fmt: skip

# Pin yếu (9.2): < 20 % thì mở, chỉ hết khi ≥ 30 %; nguồn ngoài thì bỏ qua
BATTERY_OPEN_BELOW = 20
BATTERY_CLEAR_AT = 30
SENSOR_ERROR_STREAK = 3  # error_streak ≥ 3 với cảm biến đang bật

# Cột dữ liệu ứng với `metric` theo `basis`
SAMPLE_COLUMNS = {"aqi": "aqi_instant", "pm25": "pm25", "pm10": "pm10", "co2": "co2", "tvoc": "tvoc",
                  "temperature": "temperature", "humidity": "humidity"}  # fmt: skip
HOURLY_COLUMNS = {"aqi": "aqi", "pm25": "pm25_avg", "pm10": "pm10_avg", "co2": "co2_avg", "tvoc": "tvoc_avg",
                  "temperature": "temperature_avg", "humidity": "humidity_avg"}  # fmt: skip


def rank(severity: str | None) -> int:
    """Thứ tự mức: None (bình thường) = -1, info = 0, warning = 1, critical = 2."""
    return SEVERITIES.index(severity) if severity in SEVERITIES else -1


def _hits(operator: str, value: float, limit: float) -> bool:
    """`value operator limit`, vd 215 >= 201."""
    return {">": value > limit, ">=": value >= limit, "<": value < limit, "<=": value <= limit}[operator]


def _cleared(operator: str, value: float, clear: float) -> bool:
    """Đã hết một mức: quy tắc `>`/`>=` hết khi xuống dưới ngưỡng hết (AQI < 141); quy tắc `<`/`<=` hết khi lên tới
    ngưỡng hết (pin ≥ 30 %, backend_design 9.2)."""
    return value < clear if operator in (">", ">=") else value >= clear


def reached(levels: list[dict], operator: str, value: float) -> str | None:
    """Mức cao nhất mà giá trị đạt ngưỡng (`threshold`), hoặc None."""
    hit = [lv["severity"] for lv in levels if _hits(operator, value, lv["threshold"])]
    return max(hit, key=rank) if hit else None


def next_level(levels: list[dict], operator: str, current: str | None, value: float) -> str | None:
    """Mức sau khi nhận `value` (bảng 9.1). Ví dụ AQI giờ: 160 → warning; 215 → critical; 195 → vẫn critical
    (hết khi < 191); 185 → warning; 135 → None (đóng).
    - Đạt mức cao hơn mức hiện tại → nâng (hoặc mở khi đang bình thường).
    - Chưa xuống dưới `clear_threshold` của mức hiện tại → giữ.
    - Xuống dưới → mức thấp hơn cao nhất mà giá trị chưa xuống dưới ngưỡng hết của nó; không còn mức nào → đóng."""
    top = reached(levels, operator, value)
    if rank(top) > rank(current):
        return top
    if current is None:
        return None
    by_severity = {lv["severity"]: lv for lv in levels}
    if current in by_severity and not _cleared(operator, value, by_severity[current]["clear_threshold"]):
        return current
    lower = [
        lv["severity"]
        for lv in levels
        if rank(lv["severity"]) < rank(current) and not _cleared(operator, value, lv["clear_threshold"])
    ]
    return max(lower, key=rank) if lower else None


def battery_level(current: str | None, severity: str, battery_pct: int | None) -> str | None:
    """Pin yếu có trễ: mở khi < 20 %, giữ tới khi ≥ 30 %; không có số đo pin thì giữ nguyên."""
    if battery_pct is None:
        return current
    levels = [{"severity": severity, "threshold": BATTERY_OPEN_BELOW, "clear_threshold": BATTERY_CLEAR_AT}]
    return next_level(levels, "<", current, battery_pct)


def validate_levels(levels: list[dict], operator: str) -> str | None:
    """Kiểm tra `levels` của quy tắc ngưỡng (R26): mức khác nhau, tăng dần; ngưỡng hết không vượt ngưỡng mở.
    Trả thông điệp lỗi hoặc None."""
    if not levels:
        return "Cần ít nhất một mức"
    sev = [lv.get("severity") for lv in levels]
    if any(s not in SEVERITIES for s in sev) or len(set(sev)) != len(sev):
        return "Mức phải là info/warning/critical và không trùng"
    if [rank(s) for s in sev] != sorted(rank(s) for s in sev):
        return "Các mức phải xếp tăng dần"
    up = operator in (">", ">=")
    thresholds = [lv["threshold"] for lv in levels]
    if thresholds != (sorted(thresholds) if up else sorted(thresholds, reverse=True)) or len(set(thresholds)) != len(
        thresholds
    ):
        return "Ngưỡng của mức cao hơn phải nghiêm ngặt hơn mức thấp hơn"
    for lv in levels:
        if (up and lv["clear_threshold"] > lv["threshold"]) or (not up and lv["clear_threshold"] < lv["threshold"]):
            return "Ngưỡng hết không được vượt ngưỡng mở (để có khoảng trễ)"
    return None
