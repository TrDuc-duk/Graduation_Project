// Kiểu dữ liệu của API công khai /public/*, khớp backend/app/modules/stations/schemas.py và stations/service.py.
// Thời gian là chuỗi ISO 8601 +07:00; null = không có số đo hợp lệ (KHÔNG phải 0).

export type LevelKey = "good" | "moderate" | "usg" | "unhealthy" | "very_unhealthy" | "hazardous";
export type Tone = "ok" | "info" | "warning" | "critical";

/** Số đo tin cậy mới nhất; `aqi_instant` có thể dùng làm chỉ số tham khảo khi chưa có AQI giờ. */
export interface LatestOut {
  measured_at: string;
  time_estimated: boolean;
  age_minutes: number;
  aqi_instant: number | null;
  pm25: number | null;
  pm10: number | null;
  temperature: number | null;
  humidity: number | null;
  co2: number | null;
  tvoc: number | null;
}

/** AQI giờ hiện hành (giờ đã đóng gần nhất, nhãn h = cửa sổ (h−1, h]): ưu tiên khi có dữ liệu. */
export interface HourlyOut {
  hour_end: string;
  aqi: number | null;
  level: LevelKey | null;
  dominant: "pm25" | "pm10" | null;
  n_samples: number;
  coverage: number | null;
}

export interface StationOut {
  id: string; // station_code, vd ST001
  name: string;
  district: string | null;
  latitude: number;
  longitude: number;
  environment: string;
  is_simulated: boolean;
  online: boolean;
  latest: LatestOut | null;
  hourly: HourlyOut | null;
}

export interface Freshness {
  last_received_at: string | null;
  age_s: number | null;
  stale_after_s: number;
  is_stale: boolean;
}

export interface StationDetail extends StationOut {
  freshness: Freshness;
  units: Record<string, string>;
}

export interface StationsOut {
  items: StationOut[];
}

export interface StationFeature {
  type: "Feature";
  id: string;
  geometry: { type: "Point"; coordinates: [number, number] }; // [kinh độ, vĩ độ]
  properties: Omit<StationOut, "latitude" | "longitude">;
}

export interface StationsGeoJson {
  type: "FeatureCollection";
  features: StationFeature[];
}

export interface PublicOverview {
  n_stations: number;
  n_online: number;
  aqi_avg: number | null;
  most_polluted: { id: string; name: string; aqi: number; level: LevelKey } | null;
  last_updated_at: string | null;
  default_station_id: string | null;
}

export interface AqiLevel {
  level: LevelKey;
  min: number;
  max: number;
  color: string;
  soft: string;
  text_color: string;
  label: string;
  advice: string;
  alert: { tone: Tone; title: string; message: string };
}

export interface AqiScale {
  items: AqiLevel[];
}

export type SeriesMetric = "aqi" | "pm25" | "pm10" | "temperature" | "humidity" | "co2" | "tvoc";
export type Resolution = "raw" | "5min" | "hour" | "day";

/** Chuỗi thời gian dạng cột; mỗi thông số là một mảng cùng độ dài với `time`. */
export interface Series {
  station_id: string;
  resolution: Resolution;
  from: string;
  to: string;
  time: string[];
  units: Record<string, string>;
  n_samples?: number[]; // resolution = hour
  coverage?: (number | null)[];
  n_hours?: number[]; // resolution = day
  aqi?: (number | null)[];
  pm25?: (number | null)[];
  pm10?: (number | null)[];
  temperature?: (number | null)[];
  humidity?: (number | null)[];
  co2?: (number | null)[];
  tvoc?: (number | null)[];
}

export type Confidence = "high" | "medium" | "low";

export interface ForecastItem {
  horizon_h: number;
  target_time: string;
  aqi: number | null;
  level: LevelKey | null;
  confidence: Confidence;
  typical_error: number | null; // sai số tham khảo (MAE), KHÔNG phải khoảng tin cậy
  error_source: "live" | "training" | null;
}

export type ForecastStatus = "ok" | "stale" | "insufficient_history" | "no_data" | "error" | "unavailable";

export interface ForecastOut {
  station_id: string;
  status: ForecastStatus;
  freshness: { age_hours: number | null; expected_input_hour: string | null };
  forecast: {
    model_version: string;
    input_hour: string;
    issued_at: string;
    issue_kind: "on_time" | "late" | "manual";
    input_coverage: number | null;
    items: ForecastItem[];
  } | null;
  latest_attempt: {
    input_hour: string;
    status: string;
    readiness?: { required_hours: number; missing_hours: number | null; eta_hours: number | null };
  } | null;
  message: string | null;
}

/** Trạng thái trời (backend chuẩn hóa từ mã thời tiết WMO của Open-Meteo). */
export type WeatherCondition =
  | "clear" | "mainly_clear" | "partly_cloudy" | "overcast" | "fog" | "drizzle"
  | "light_rain" | "rain" | "heavy_rain" | "showers" | "snow" | "thunderstorm" | "unknown";

/** Mức UV theo thang WHO. */
export type UvLevel = "low" | "moderate" | "high" | "very_high" | "extreme";

/** Thời tiết hiện tại tại tọa độ trạm (Open-Meteo qua backend). Gió tính bằng m/s; hướng gió là hướng gió thổi từ đó tới (độ, 0 = Bắc), theo quy ước khí tượng. */
export interface Weather {
  condition: WeatherCondition;
  is_day: boolean;
  temperature: number | null;
  apparent_temperature: number | null;
  humidity: number | null;
  cloud_cover: number | null;
  precipitation: number | null;
  precipitation_minutes: number;
  wind_speed: number | null;
  wind_gusts: number | null;
  wind_direction: number | null;
  uv_index: number | null;
  uv_level: UvLevel | null;
  observed_at: string;
  source: string;
}

/** Trạm gần vị trí người dùng (tọa độ không được lưu ở máy chủ). */
export interface NearestOut {
  items: (StationOut & { distance_m: number })[];
}

export type RankingMetric = "aqi" | "pm25";

/** Một dòng xếp hạng: trạm mất kết nối hoặc chưa có AQI giờ xếp cuối. */
export interface RankingItem {
  rank: number;
  id: string;
  name: string;
  district: string | null;
  aqi: number | null;
  level: LevelKey | null;
  pm25: number | null;
  hour_end: string | null;
  online: boolean;
  is_simulated: boolean;
}

export interface RankingOut {
  metric: RankingMetric;
  items: RankingItem[];
}

/** Chu kỳ ngày: AQI giờ trung bình theo giờ trong ngày (giờ Việt Nam), `n_hours` = số giờ có dữ liệu. */
export interface ProfileOut {
  station_id: string;
  days: number;
  items: { hour_of_day: number; aqi: number | null; n_hours: number }[];
}

/** Một giờ trong API dữ liệu công khai (PM đã cắt bớt để AQI tính lại khớp). */
export interface HourlyDataItem {
  hour_end: string;
  aqi: number | null;
  level: LevelKey | null;
  pm25: number | null;
  pm10: number | null;
  humidity: number | null;
  temperature: number | null;
}

/** `/public/stations/{code}/hourly`: trung bình giờ đã đóng của trạm trong (from, to]. */
export interface HourlyDataOut {
  station_id: string;
  name: string;
  is_simulated: boolean;
  from: string;
  to: string;
  units: Record<string, string>;
  items: HourlyDataItem[];
}

/** Sự kiện SSE công khai (backend realtime.router.PUBLIC_FIELDS). */
export type PublicEvent =
  | { type: "measurement"; station_id: string; measured_at?: string; pm25?: number | null; pm10?: number | null; aqi_instant?: number | null }
  | { type: "hourly"; station_id: string; hour_end?: string; aqi?: number | null; level?: LevelKey | null }
  | { type: "forecast"; station_id: string; input_hour?: string; issued_at?: string; status?: string }
  | { type: "station_status"; station_id: string; online?: boolean };
