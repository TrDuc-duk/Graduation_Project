import { type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { useOutletContext } from "react-router";
import { publicKeys } from "@/api/public";
import { currentLang } from "@/i18n";
import { type SseStatus, useSse } from "./useSse";

export const FLUSH_MS = 300; // gom các sự kiện đến dồn dập thành một lượt làm mới
export const POLL_LIMITED_MS = 60_000; // SSE bị giới hạn (429) hoặc mất: làm mới REST mỗi 60 giây
export const POLL_HEALTHY_MS = 5 * 60_000; // SSE khỏe vẫn làm mới định kỳ để độ mới/online đúng theo thời gian

/** Trạng thái realtime của khu công khai, chia cho các trang qua Outlet context của layout. */
export interface PublicLive {
  status: SseStatus;
  /** Chu kỳ làm mới REST cho query của trang, theo tình trạng SSE. */
  refetchMs: number;
}

/** Khóa cần làm mới theo một sự kiện công khai (backend_design 12.5); làm mới theo tiền tố khóa. */
export function keysFor(name: string, data: unknown): QueryKey[] {
  const code = (data as { station_id?: string } | null)?.station_id;
  if (!code) return [];
  const lists = [publicKeys.stations(), publicKeys.geojson(), publicKeys.overview()];
  switch (name) {
    case "measurement":
    case "station_status":
      return [publicKeys.station(code), ...lists];
    case "hourly": // AQI giờ: thẻ, màu bản đồ, biểu đồ giờ của trạm, xếp hạng
      return [publicKeys.station(code), [...publicKeys.stationAll(code), "series"], ...lists, [...publicKeys.all, "ranking"]];
    case "forecast":
      return [publicKeys.forecast(code)];
    default:
      return [];
  }
}

/** Làm mới gom theo đợt: mỗi khóa một lần trong `flushMs`. */
export function createInvalidator(client: QueryClient, flushMs = FLUSH_MS) {
  const pending = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    for (const queryKey of pending.values()) void client.invalidateQueries({ queryKey });
    pending.clear();
  };
  return {
    add(keys: QueryKey[]) {
      for (const k of keys) pending.set(JSON.stringify(k), k);
      if (keys.length && timer === undefined) timer = setTimeout(flush, flushMs);
    },
    /** Kết nối lại / resync: tải lại mọi query công khai (backend không phát lại sự kiện cũ). */
    all() {
      pending.clear();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      void client.invalidateQueries({ queryKey: publicKeys.all });
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

/** Một kết nối `/stream/public` cho cả layout công khai (không lọc trạm), cập nhật cache theo sự kiện. */
export function usePublicLive(): PublicLive {
  const client = useQueryClient();
  const invalidator = useRef<ReturnType<typeof createInvalidator> | null>(null);
  invalidator.current ??= createInvalidator(client);
  useEffect(() => () => invalidator.current?.dispose(), []);

  const status = useSse({
    path: "/stream/public",
    onEvent: (name, data) => invalidator.current?.add(keysFor(name, data)),
    onResync: () => invalidator.current?.all(),
    headers: () => ({ "Accept-Language": currentLang() }),
  });
  return useMemo(
    () => ({ status, refetchMs: status === "open" ? POLL_HEALTHY_MS : POLL_LIMITED_MS }),
    [status],
  );
}

/** Trạng thái realtime cho một trang trong layout công khai. */
export function useLive(): PublicLive {
  return useOutletContext<PublicLive>();
}
