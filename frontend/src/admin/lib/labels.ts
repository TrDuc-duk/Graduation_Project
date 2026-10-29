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

/** Tông màu của nhãn trạng thái (đi kèm chữ). */
export type Tone = "ok" | "warn" | "danger" | "info" | "muted";

export function toneOf(code: string): Tone {
  if (["active", "online", "ok", "done", "available"].includes(code)) return "ok";
  if (["pending", "maintenance", "warning", "warming_up", "insufficient_history", "disabled", "running", "late"].includes(code)) return "warn";
  if (["error", "offline", "failed", "critical", "invalid", "missing"].includes(code)) return "danger";
  if (["info", "manual", "catchup"].includes(code)) return "info";
  return "muted";
}
