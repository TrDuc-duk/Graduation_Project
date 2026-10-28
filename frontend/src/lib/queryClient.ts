import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/client";

/** Thử lại tối đa 2 lần khi mất mạng hoặc lỗi máy chủ (5xx); lỗi 4xx (sai tham số, không tìm thấy) không thử lại. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (!(error instanceof ApiError)) return false;
  return error.offline || error.status >= 500;
}

/** Cache dữ liệu server dùng chung (FE1: TanStack Query). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
    },
  });
}
