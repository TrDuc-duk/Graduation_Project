// API công khai /public/* (backend_design 11.3–11.5, 11.11). Query key luôn gồm ngôn ngữ vì nhãn do backend dịch:
// đổi ngôn ngữ là đổi khóa, TanStack Query tự tải lại bằng ngôn ngữ mới.
import { currentLang } from "@/i18n";
import { API_BASE, request } from "./client";
import type {
  AqiScale,
  ForecastOut,
  HourlyDataOut,
  NearestOut,
  ProfileOut,
  PublicOverview,
  RankingMetric,
  RankingOut,
  Resolution,
  Series,
  SeriesMetric,
  StationDetail,
  StationsGeoJson,
  StationsOut,
  Weather,
} from "./publicTypes";

/** Khóa cache của TanStack Query; `["public", ngôn ngữ]` đứng đầu để làm mới cả nhóm khi kết nối lại SSE. */
export const publicKeys = {
  get all() {
    return ["public", currentLang()] as const;
  },
  scale: () => [...publicKeys.all, "aqi-scale"] as const,
  overview: () => [...publicKeys.all, "overview"] as const,
  stations: () => [...publicKeys.all, "stations"] as const,
  geojson: () => [...publicKeys.all, "stations.geojson"] as const,
  stationAll: (code: string) => [...publicKeys.all, "station", code] as const, // mọi dữ liệu của một trạm
  station: (code: string) => [...publicKeys.all, "station", code, "detail"] as const,
  forecast: (code: string) => [...publicKeys.all, "station", code, "forecast"] as const,
  weather: (code: string) => [...publicKeys.all, "station", code, "weather"] as const,
  profile: (code: string, days: number) => [...publicKeys.all, "station", code, "profile", days] as const,
  ranking: (metric: RankingMetric) => [...publicKeys.all, "ranking", metric] as const,
  hourlyData: (code: string, from: string, to: string) => [...publicKeys.all, "station", code, "hourly-data", from, to] as const,
  series: (code: string, q: SeriesQuery) =>
    [...publicKeys.all, "station", code, "series", q.resolution, q.from ?? null, q.to ?? null, q.metrics.join(",")] as const,
};

export interface SeriesQuery {
  metrics: SeriesMetric[];
  resolution: Resolution;
  from?: string; // ISO; bỏ trống = 24 giờ gần nhất (mặc định của backend)
  to?: string;
}

const enc = encodeURIComponent;

export const fetchScale = (signal?: AbortSignal) => request<AqiScale>("/public/aqi-scale", { signal });
export const fetchOverview = (signal?: AbortSignal) => request<PublicOverview>("/public/overview", { signal });
export const fetchStations = (signal?: AbortSignal) => request<StationsOut>("/public/stations", { signal });
export const fetchGeoJson = (signal?: AbortSignal) => request<StationsGeoJson>("/public/stations.geojson", { signal });

/** Chi tiết trạm; không tồn tại hoặc không công khai → ApiError STATION_NOT_FOUND (404). */
export const fetchStation = (code: string, signal?: AbortSignal) =>
  request<StationDetail>(`/public/stations/${enc(code)}`, { signal });

export const fetchForecast = (code: string, signal?: AbortSignal) =>
  request<ForecastOut>(`/public/stations/${enc(code)}/forecast`, { signal });

/** Thời tiết tại trạm; 503 WEATHER_UNAVAILABLE / WEATHER_DISABLED → giao diện ẩn thẻ. */
export const fetchWeather = (code: string, signal?: AbortSignal) =>
  request<Weather>(`/public/stations/${enc(code)}/weather`, { signal });

/** Chuỗi thời gian; khoảng quá dài cho độ phân giải → ApiError RANGE_TOO_LARGE (details.max_days). */
export function fetchSeries(code: string, q: SeriesQuery, signal?: AbortSignal): Promise<Series> {
  const params = new URLSearchParams({ metrics: q.metrics.join(","), resolution: q.resolution });
  if (q.from) params.set("from", q.from);
  if (q.to) params.set("to", q.to);
  return request<Series>(`/public/stations/${enc(code)}/series?${params}`, { signal });
}

/** Trạm gần tọa độ nhất (mặc định 1 trạm); tọa độ chỉ dùng cho lần gọi này, không lưu. */
export const fetchNearest = (lat: number, lng: number, limit = 1, signal?: AbortSignal) =>
  request<NearestOut>(`/public/stations/nearest?${new URLSearchParams({ lat: String(lat), lng: String(lng), limit: String(limit) })}`, { signal });

/** Xếp hạng trạm theo AQI giờ hoặc PM2.5 giờ mới nhất (cao trước). */
export const fetchRanking = (metric: RankingMetric, signal?: AbortSignal) =>
  request<RankingOut>(`/public/ranking?metric=${metric}`, { signal });

/** AQI giờ trung bình theo giờ trong ngày của `days` ngày gần nhất. */
export const fetchProfile = (code: string, days: number, signal?: AbortSignal) =>
  request<ProfileOut>(`/public/stations/${enc(code)}/profile?days=${days}`, { signal });

/** Đường dẫn API dữ liệu theo giờ (tương đối, cùng origin); dùng cho nút tải và khối "link API". */
export function hourlyDataPath(code: string, from: string, to: string, format: "json" | "csv"): string {
  // Giữ dấu ":" cho dễ đọc khi chép; "+" của múi giờ vẫn phải mã hóa (%2B), nếu không máy chủ đọc thành dấu cách
  const q = (v: string) => enc(v).replace(/%3A/gi, ":");
  return `${API_BASE}/public/stations/${enc(code)}/hourly?from=${q(from)}&to=${q(to)}&format=${format}`;
}

/** Trung bình giờ đã đóng của trạm (tối đa 31 ngày); quá dài → ApiError RANGE_TOO_LARGE. */
export const fetchHourlyData = (code: string, from: string, to: string, signal?: AbortSignal) =>
  request<HourlyDataOut>(`/public/stations/${enc(code)}/hourly?${new URLSearchParams({ from, to, format: "json" })}`, { signal });
