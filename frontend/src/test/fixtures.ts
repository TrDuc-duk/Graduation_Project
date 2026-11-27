// Dữ liệu mẫu đúng hình dạng API công khai (lấy theo response thật của backend E2E).
import type { AqiLevel, ForecastOut, Series, StationDetail, Weather } from "@/api/publicTypes";

const lv = (level: AqiLevel["level"], min: number, max: number, color: string, label: string, tone: AqiLevel["alert"]["tone"]): AqiLevel => ({
  level, min, max, color, soft: "#eeeeee", text_color: "#111111", label, advice: `Khuyến nghị ${label}`,
  alert: { tone, title: `Cảnh báo ${label}`, message: `Thông điệp ${label}` },
}); // fmt: skip

export const SCALE = {
  items: [
    lv("good", 0, 50, "#a8e05f", "Tốt", "ok"),
    lv("moderate", 51, 100, "#fdd64b", "Trung bình", "info"),
    lv("usg", 101, 150, "#ff9b57", "Không tốt cho nhóm nhạy cảm", "warning"),
    lv("unhealthy", 151, 200, "#fe6a69", "Không lành mạnh", "warning"),
    lv("very_unhealthy", 201, 300, "#a97abc", "Rất không tốt", "critical"),
    lv("hazardous", 301, 500, "#a87383", "Nguy hiểm", "critical"),
  ],
};

export const UNITS = { pm25: "µg/m³", pm10: "µg/m³", temperature: "°C", humidity: "%", co2: "ppm", tvoc: "ppb" };

export function station(over: Partial<StationDetail> = {}): StationDetail {
  return {
    id: "ST001", name: "Trạm Bách Khoa", district: "Hai Bà Trưng", latitude: 21.0, longitude: 105.8,
    environment: "outdoor", is_simulated: false, online: true,
    latest: { measured_at: "2026-10-29T00:45:00+07:00", time_estimated: false, age_minutes: 7, aqi_instant: 30,
      pm25: 7.2, pm10: 13.7, temperature: 30.0, humidity: 68.0, co2: 620, tvoc: null },
    hourly: { hour_end: "2026-10-29T00:00:00+07:00", aqi: 52, level: "moderate", dominant: "pm25", n_samples: 12, coverage: 1 },
    freshness: { last_received_at: "2026-10-29T00:45:00+07:00", age_s: 420, stale_after_s: 3900, is_stale: false },
    units: UNITS, ...over,
  }; // fmt: skip
}

export function forecast(over: Partial<ForecastOut> = {}): ForecastOut {
  const items = [3, 6, 12, 24, 27].map((h) => ({
    horizon_h: h, target_time: new Date(Date.parse("2026-10-29T00:00:00+07:00") + h * 3600_000).toISOString(),
    aqi: 100 + h, level: "usg" as const, confidence: (h >= 27 ? "low" : h <= 6 ? "high" : "medium") as "low" | "high" | "medium",
    typical_error: 17.5, error_source: "training" as const,
  })); // fmt: skip
  return {
    station_id: "ST001", status: "ok", freshness: { age_hours: 0, expected_input_hour: "2026-10-29T00:00:00+07:00" },
    forecast: { model_version: "v1", input_hour: "2026-10-29T00:00:00+07:00", issued_at: "2026-10-29T00:05:00+07:00",
      issue_kind: "on_time", input_coverage: 1, items },
    latest_attempt: { input_hour: "2026-10-29T00:00:00+07:00", status: "ok" }, message: null, ...over,
  }; // fmt: skip
}

export function series(aqi: (number | null)[]): Series {
  const end = Date.parse("2026-10-29T00:00:00+07:00");
  const time = aqi.map((_, i) => new Date(end - (aqi.length - 1 - i) * 3600_000).toISOString());
  return { station_id: "ST001", resolution: "hour", from: time[0], to: time.at(-1)!, time, units: UNITS, aqi,
    pm25: aqi.map(() => 10), pm10: aqi.map(() => 15), temperature: aqi.map(() => 30), humidity: aqi.map(() => 70) }; // fmt: skip
}

export const STATIONS = { items: [station(), station({ id: "ST003", name: "Mô phỏng Hồ Tây", is_simulated: true })] };
export const OVERVIEW = { n_stations: 2, n_online: 1, aqi_avg: 52, most_polluted: null, last_updated_at: null, default_station_id: null };

/** Thời tiết hiện tại tại trạm (dạng response `/public/stations/{code}/weather`). */
export function weather(over: Partial<Weather> = {}): Weather {
  return {
    condition: "light_rain", is_day: true, temperature: 29, apparent_temperature: 33.5, humidity: 78, cloud_cover: 87,
    precipitation: 0.4, precipitation_minutes: 15, wind_speed: 2.1, wind_gusts: 5.3, wind_direction: 135, uv_index: 6,
    uv_level: "high", observed_at: "2026-10-04T14:20:00+07:00", source: "open-meteo", ...over,
  }; // fmt: skip
}
