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
