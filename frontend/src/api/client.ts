// Gọi API backend qua /api (cùng origin, Vite proxy ở dev). Lỗi được chuẩn hóa thành ApiError {code, message}.

export const API_BASE = import.meta.env.VITE_API_BASE ?? "/api/v1";
export const LANG = "vi"; // giao diện công khai chưa song ngữ; vẫn gửi Accept-Language để backend trả đúng nhãn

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
      headers: { "Accept-Language": LANG, ...(body !== undefined && { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Không kết nối được tới máy chủ", "NETWORK", true);
  }
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/** GET một endpoint, trả JSON (giữ cho các trang đang dùng). */
export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { signal });
}

/** Response lỗi → ApiError. 502/503/504 không có thân lỗi của backend nghĩa là backend không phản hồi (offline). */
export async function toApiError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  const error = body?.error;
  const offline = !error && res.status >= 502 && res.status <= 504;
  return new ApiError(
    error?.message ?? `Lỗi máy chủ (${res.status})`,
    error?.code ?? `HTTP_${res.status}`,
    offline,
    res.status,
    error?.details ?? {},
  );
}
