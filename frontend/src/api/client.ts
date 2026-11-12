// Gọi API backend qua /api (cùng origin, Vite proxy ở dev). Lỗi được chuẩn hóa thành ApiError {code, message}.
import i18n, { currentLang, type Lang } from "@/i18n";

export const API_BASE = import.meta.env.VITE_API_BASE ?? "/api/v1";
export const ADMIN_LANG: Lang = "vi"; // khu quản trị luôn tiếng Việt; trang công khai gửi ngôn ngữ đang chọn

/** Lỗi khi gọi API: `offline` = không tới được máy chủ; còn lại có mã lỗi, thông điệp (đã dịch) và chi tiết. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly offline = false,
    readonly status = 0,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** Gửi request, trả JSON; lỗi mạng → ApiError(offline), lỗi HTTP → ApiError theo `{"error": {code, message}}`. */
export async function request<T>(path: string, { method = "GET", body, headers, signal }: RequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      signal,
      headers: { "Accept-Language": currentLang(), ...(body !== undefined && { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(i18n.t("errors.network"), "NETWORK", true);
  }
  if (!res.ok) throw await toApiError(res, currentLang());
  return (await res.json()) as T;
}

/** GET một endpoint, trả JSON (giữ cho các trang đang dùng). */
export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { signal });
}

/** Response lỗi → ApiError. 502/503/504 không có thân lỗi của backend nghĩa là backend không phản hồi (offline).
 * `lang` chỉ dùng cho thông điệp dự phòng khi backend không gửi lỗi có cấu trúc (Admin luôn "vi"). */
export async function toApiError(res: Response, lang: Lang = ADMIN_LANG): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  const error = body?.error;
  const offline = !error && res.status >= 502 && res.status <= 504;
  return new ApiError(
    error?.message ?? i18n.t("errors.server", { lng: lang, status: res.status }),
    error?.code ?? `HTTP_${res.status}`,
    offline,
    res.status,
    error?.details ?? {},
  );
}
