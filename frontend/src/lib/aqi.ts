// Tra mức AQI trên thang do backend trả (/public/aqi-scale): màu, nhãn, khuyến nghị, cảnh báo đều từ backend
// (frontend_design 1, 8). Frontend không tự tính AQI và không giữ bảng màu riêng.
import type { AqiLevel, LevelKey, StationOut } from "@/api/publicTypes";

/** Mức theo mã (`hourly.level`, `forecast.items[].level`); không có thang hoặc mã → null. */
export function levelByKey(levels: AqiLevel[] | undefined, key: LevelKey | null | undefined): AqiLevel | null {
  if (!levels || !key) return null;
  return levels.find((l) => l.level === key) ?? null;
}

/** Mức chứa một giá trị AQI do backend tính (vd AQI tức thời, điểm trên biểu đồ); trên mức cao nhất → mức cao nhất. */
export function levelByValue(levels: AqiLevel[] | undefined, aqi: number | null | undefined): AqiLevel | null {
  if (!levels?.length || aqi === null || aqi === undefined || Number.isNaN(aqi)) return null;
  return levels.find((l) => aqi <= l.max) ?? levels[levels.length - 1];
}

/** Trạm thật đang mất kết nối (`online = false`). Trạm mô phỏng không có thiết bị nên không bao giờ "mất kết nối":
 * dữ liệu của nó là dữ liệu giờ nạp sẵn, độ mới thể hiện qua nhãn giờ của AQI giờ. */
export function isOffline(station: Pick<StationOut, "online" | "is_simulated">): boolean {
  return !station.online && !station.is_simulated;
}
