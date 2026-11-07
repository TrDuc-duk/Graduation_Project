// Nhãn tiếng Việt cho mã trạng thái do backend trả (luôn hiện chữ, không chỉ màu).

export const NODE_STATUS: Record<string, string> = {
  pending: "Chờ duyệt",
  active: "Hoạt động",
  maintenance: "Bảo trì",
  retired: "Ngưng hoạt động",
};
export const GATEWAY_STATUS: Record<string, string> = {
  pending: "Chờ duyệt",
  active: "Hoạt động",
  disabled: "Tạm dừng",
  retired: "Ngưng hoạt động",
};
export const CONNECTIVITY: Record<string, string> = { online: "Trực tuyến", offline: "Mất kết nối", unknown: "Chưa rõ" };
export const ENVIRONMENT: Record<string, string> = { outdoor: "Ngoài trời", roadside: "Ven đường", indoor: "Trong nhà", other: "Khác" };
export const POWER: Record<string, string> = { battery: "Pin", external: "Nguồn ngoài", unknown: "Chưa rõ" };
export const SENSOR_HEALTH: Record<string, string> = { ok: "Tốt", warming_up: "Đang khởi động", error: "Lỗi", unknown: "Chưa rõ" };
export const RUN_STATUS: Record<string, string> = {
  running: "Đang chạy",
  ok: "Thành công",
  insufficient_history: "Thiếu lịch sử",
  no_data: "Không có dữ liệu",
  error: "Lỗi",
};
export const ISSUE_KIND: Record<string, string> = { on_time: "Đúng hạn", late: "Muộn", catchup: "Chạy bù", manual: "Chạy tay" };
export const MODEL_STATUS: Record<string, string> = { available: "Hợp lệ", invalid: "Không hợp lệ", missing: "Mất thư mục" };
export const SEVERITY: Record<string, string> = { info: "Thông tin", warning: "Cảnh báo", critical: "Nghiêm trọng" };
export const OUTBOX_STATUS: Record<string, string> = { pending: "Đang chờ", done: "Xong", failed: "Lỗi" };
export const ALERT_STATUS: Record<string, string> = { open: "Đang mở", acknowledged: "Đã xác nhận", resolved: "Đã đóng" };
export const ALERT_KIND: Record<string, string> = {
  threshold: "Vượt ngưỡng",
  node_offline: "Node mất kết nối",
  gateway_offline: "Gateway mất kết nối",
  battery_low: "Pin yếu",
  sensor_error: "Cảm biến lỗi",
};
export const ALERT_EVENT: Record<string, string> = {
  opened: "Mở cảnh báo",
  escalated: "Nâng mức",
  deescalated: "Hạ mức",
  resolved: "Đóng",
  acknowledged: "Xác nhận",
  late_exceedance: "Vượt ngưỡng (phát hiện muộn)",
};
export const NOTIFY_STATUS: Record<string, string> = {
  pending: "Chờ gửi",
  sending: "Đang gửi",
  sent: "Đã gửi",
  failed: "Gửi lỗi",
  skipped: "Không gửi",
};
export const METRIC: Record<string, string> = {
  aqi: "AQI", pm25: "PM2.5", pm10: "PM10", co2: "CO₂", tvoc: "TVOC", temperature: "Nhiệt độ", humidity: "Độ ẩm",
};
export const BASIS: Record<string, string> = { sample: "Từng số đo", hourly: "Trung bình giờ" };

/** Tông màu của nhãn trạng thái (đi kèm chữ). */
export type Tone = "ok" | "warn" | "danger" | "info" | "muted";

export function toneOf(code: string): Tone {
  if (["active", "online", "ok", "done", "available", "sent"].includes(code)) return "ok";
  if (["pending", "maintenance", "warning", "warming_up", "insufficient_history", "disabled", "running", "late", "open", "sending"].includes(code)) return "warn";
  if (["error", "offline", "failed", "critical", "invalid", "missing"].includes(code)) return "danger";
  if (["info", "manual", "catchup", "acknowledged"].includes(code)) return "info";
  return "muted";
}

export const ROLE: Record<string, string> = { admin: "Quản trị viên", operator: "Vận hành" };

export const SETTING_GROUP: Record<string, string> = {
  public: "Trang công khai",
  devices: "Thiết bị & kết nối",
  quality: "Chất lượng dữ liệu",
  limits: "Giới hạn tải",
  telegram: "Thông báo Telegram",
  system: "Hệ thống",
  forecast: "Dự báo (chỉ xem)",
};

/** Tên và đơn vị của từng khóa app_settings (backend_design 15.2). */
export const SETTING_LABEL: Record<string, { label: string; unit?: string; hint?: string }> = {
  default_station_id: { label: "Trạm mặc định", hint: "Trang chủ khi không có vị trí và Xiaozhi dùng trạm này" },
  gateway_offline_after_s: { label: "Gateway mất kết nối sau", unit: "giây" },
  default_node_offline_after_s: { label: "Node mất kết nối sau (khi chưa rõ chu kỳ)", unit: "giây" },
  address_quarantine_days: { label: "Cách ly địa chỉ LoRa của node ngưng hoạt động", unit: "ngày" },
  gateway_flush_interval_s: { label: "Chu kỳ gửi batch của Gateway", unit: "giây", hint: "Hằng số firmware" },
  gateway_heartbeat_interval_s: { label: "Chu kỳ heartbeat của Gateway", unit: "giây", hint: "Hằng số firmware" },
  hourly_min_samples: { label: "Số mẫu tối thiểu để tính một giờ", unit: "mẫu" },
  hour_close_grace_s: { label: "Chờ thêm trước khi đóng giờ", unit: "giây" },
  stale_gap_factor: { label: "Hệ số phát hiện batch cũ", unit: "×" },
  stale_send_tolerance_s: { label: "Dung sai gửi batch", unit: "giây" },
  max_msg_gap: { label: "Khoảng hụt số thứ tự tin tối đa", unit: "tin" },
  interval_max_iqr_ratio: { label: "Độ phân tán tối đa của chu kỳ đo", unit: "tỉ lệ" },
  pm_spike_delta: { label: "Ngưỡng nhảy vọt PM", unit: "µg/m³" },
  telemetry_gateway_limit_per_min: { label: "Request telemetry mỗi Gateway", unit: "/phút" },
  telemetry_ip_error_limit_per_min: { label: "Request lỗi mỗi IP", unit: "/phút" },
  telemetry_global_limit_per_min: { label: "Request telemetry toàn hệ thống", unit: "/phút" },
  sse_max_per_ip: { label: "Kết nối realtime mỗi IP", unit: "kết nối" },
  sse_max_per_admin: { label: "Kết nối realtime mỗi tài khoản Admin", unit: "kết nối" },
  sse_max_total: { label: "Kết nối realtime toàn hệ thống", unit: "kết nối" },
  sse_queue_size: { label: "Hàng đợi sự kiện mỗi kết nối", unit: "sự kiện" },
  refresh_grace_s: { label: "Ân hạn khi làm mới phiên đồng thời", unit: "giây" },
  telegram_enabled: { label: "Gửi cảnh báo qua Telegram" },
  telegram_min_severity: { label: "Mức tối thiểu để gửi" },
  disk_warn_pct: { label: "Cảnh báo khi ổ đĩa đầy", unit: "%" },
  disk_critical_pct: { label: "Nghiêm trọng khi ổ đĩa đầy", unit: "%" },
  public_horizons: { label: "Mốc dự báo công khai", unit: "giờ" },
  forecast_confidence: { label: "Độ tin cậy theo mốc" },
  forecast_catchup_max_hours: { label: "Chạy bù dự báo tối đa", unit: "giờ" },
  forecast_late_after_s: { label: "Dự báo bị coi là muộn sau", unit: "giây" },
  forecast_stale_max_h: { label: "Dự báo cũ tối đa", unit: "giờ" },
  forecast_max_attempts: { label: "Số lần thử chạy dự báo", unit: "lần" },
};
