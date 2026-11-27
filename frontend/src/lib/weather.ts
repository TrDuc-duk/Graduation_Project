// Hàm hiển thị thời tiết: cấp gió Beaufort, hướng gió 8 phương, nhóm sức gió. Chữ hiển thị nằm trong i18n.

/** Ngưỡng trên (m/s) của cấp Beaufort 0–11; từ 32,7 m/s là cấp 12. */
const BEAUFORT_UPPER = [0.5, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];

/** Cấp gió Beaufort (0–12) từ tốc độ gió m/s. */
export function beaufort(speed: number): number {
  const level = BEAUFORT_UPPER.findIndex((upper) => speed < upper);
  return level === -1 ? 12 : level;
}

export type WindStrength = "calm" | "light" | "moderate" | "strong" | "gale" | "storm";

/** Nhóm sức gió để hiển thị chữ: lặng (0), nhẹ (1–3), vừa (4–5), mạnh (6–7), gió bão (8–9), bão mạnh (từ 10). */
export function windStrength(level: number): WindStrength {
  if (level === 0) return "calm";
  if (level <= 3) return "light";
  if (level <= 5) return "moderate";
  if (level <= 7) return "strong";
  if (level <= 9) return "gale";
  return "storm";
}

export const COMPASS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
export type Compass = (typeof COMPASS)[number];

/** Hướng gió 8 phương từ góc độ (0 = Bắc, theo chiều kim đồng hồ). */
export function compass(degrees: number): Compass {
  const index = Math.round((((degrees % 360) + 360) % 360) / 45) % 8;
  return COMPASS[index];
}

/** Khóa i18n tên trạng thái trời; trời quang/ít mây ban đêm dùng tên riêng ("trời quang" thay vì "nắng"). */
export function conditionKey(condition: string, isDay: boolean): string {
  const night = !isDay && (condition === "clear" || condition === "mainly_clear");
  return `weather.condition.${condition}${night ? "_night" : ""}`;
}

/** m/s → km/h (làm tròn số nguyên). */
export const kmh = (speed: number) => Math.round(speed * 3.6);

/** Vị trí điểm đánh dấu trên thanh UV (0–100 %): thang WHO 0 → 11+, quá 11 thì nằm ở cuối thanh. */
export const uvPercent = (uv: number) => (Math.min(Math.max(uv, 0), 11) / 11) * 100;
