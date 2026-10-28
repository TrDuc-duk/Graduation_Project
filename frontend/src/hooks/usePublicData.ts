import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import {
  fetchForecast,
  fetchGeoJson,
  fetchScale,
  fetchSeries,
  fetchStation,
  fetchStations,
  fetchWeather,
  publicKeys,
  type SeriesQuery,
} from "@/api/public";
import { useLive } from "./usePublicLive";

/** Thang AQI (màu, nhãn, khuyến nghị) — đổi rất hiếm nên giữ suốt phiên. */
export function useScale() {
  return useQuery({ queryKey: publicKeys.scale(), queryFn: ({ signal }) => fetchScale(signal), staleTime: Infinity });
}

/** Danh sách trạm công khai; làm mới theo SSE và định kỳ theo tình trạng realtime. */
export function useStations() {
  const { refetchMs } = useLive();
  return useQuery({ queryKey: publicKeys.stations(), queryFn: ({ signal }) => fetchStations(signal), refetchInterval: refetchMs });
}

export function useGeoJson() {
  const { refetchMs } = useLive();
  return useQuery({ queryKey: publicKeys.geojson(), queryFn: ({ signal }) => fetchGeoJson(signal), refetchInterval: refetchMs });
}

/** Chi tiết một trạm; `code` null = chưa chọn trạm. 404 không thử lại (trạm không tồn tại/không còn công khai). */
export function useStation(code: string | null) {
  const { refetchMs } = useLive();
  return useQuery({
    queryKey: publicKeys.station(code ?? ""),
    queryFn: ({ signal }) => fetchStation(code!, signal),
    enabled: Boolean(code),
    refetchInterval: refetchMs,
  });
}

export function useForecast(code: string | null) {
  const { refetchMs } = useLive();
  return useQuery({
    queryKey: publicKeys.forecast(code ?? ""),
    queryFn: ({ signal }) => fetchForecast(code!, signal),
    enabled: Boolean(code),
    refetchInterval: refetchMs,
  });
}

/** Thời tiết: backend đã cache; lỗi (503) thì giao diện ẩn thẻ, không thử lại dồn dập. */
export function useWeather(code: string | null) {
  return useQuery({
    queryKey: publicKeys.weather(code ?? ""),
    queryFn: ({ signal }) => fetchWeather(code!, signal),
    enabled: Boolean(code),
    staleTime: 10 * 60_000,
    refetchInterval: 10 * 60_000,
    retry: false,
  });
}

export function useSeries(code: string | null, q: SeriesQuery) {
  const { refetchMs } = useLive();
  return useQuery({
    queryKey: publicKeys.series(code ?? "", q),
    queryFn: ({ signal }) => fetchSeries(code!, q, signal),
    enabled: Boolean(code),
    refetchInterval: refetchMs,
    // Đổi khoảng thời gian của CÙNG trạm: giữ biểu đồ cũ trong lúc tải; đổi trạm thì không (tránh đọc nhầm số)
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[3] === code ? prev : undefined),
  });
}

/** Lỗi là "không tìm thấy trạm" (không tồn tại hoặc không còn công khai). */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.code === "STATION_NOT_FOUND";
}
