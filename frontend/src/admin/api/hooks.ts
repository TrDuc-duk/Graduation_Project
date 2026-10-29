import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { adminKeys, adminRequest } from "./client";

/** Dựng query string bỏ giá trị rỗng. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") out.set(k, String(v));
  const s = out.toString();
  return s ? `?${s}` : "";
}

/**
 * GET một API Admin, khóa cache `["admin", group, ...]` (nhóm khớp ánh xạ sự kiện SSE của useAdminLive);
 * giữ dữ liệu cũ khi đổi trang/bộ lọc; làm mới mỗi 60 giây phòng khi SSE không chạy.
 */
export function useAdminQuery<T>(group: string, path: string, options: { enabled?: boolean; refetchMs?: number } = {}) {
  return useQuery({
    queryKey: [...adminKeys.all, group, path],
    queryFn: ({ signal }) => adminRequest<T>(path, { signal }),
    enabled: options.enabled ?? true,
    refetchInterval: options.refetchMs ?? 60_000,
    placeholderData: keepPreviousData,
  });
}
