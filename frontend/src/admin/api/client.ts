import { API_BASE, ApiError, LANG, toApiError } from "@/api/client";
import { endSession, refreshSession } from "@/admin/auth/session";
import { useAuth } from "@/admin/auth/store";

export interface AdminRequestOptions {
  method?: string;
  body?: unknown; // JSON
  form?: FormData; // upload (multipart)
  signal?: AbortSignal;
}

async function send(path: string, token: string | null, { method = "GET", body, form, signal }: AdminRequestOptions) {
  try {
    return await fetch(`${API_BASE}${path}`, {
      method,
      signal,
      headers: {
        "Accept-Language": LANG,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Không kết nối được tới máy chủ", "NETWORK", true);
  }
}

/**
 * Gọi API Admin với Bearer. 401 `UNAUTHORIZED` (token hết hạn) → refresh một lần rồi gửi lại; vẫn lỗi hoặc
 * `SESSION_REVOKED` → kết thúc phiên (về trang đăng nhập). Lỗi khác (403, 404, 409, 422…) trả nguyên ApiError.
 */
export async function adminRequest<T>(path: string, options: AdminRequestOptions = {}): Promise<T> {
  let token = useAuth.getState().accessToken;
  if (!token && !(await refreshSession())) throw new ApiError("Phiên đăng nhập đã kết thúc", "UNAUTHORIZED", false, 401);
  token = useAuth.getState().accessToken;
  let res = await send(path, token, options);
  if (res.status === 401) {
    const err = await toApiError(res);
    if (err.code === "SESSION_REVOKED") {
      endSession("revoked");
      throw err;
    }
    if (err.code !== "UNAUTHORIZED") throw err; // vd sai mật khẩu hiện tại khi đổi mật khẩu
    if (!(await refreshSession())) throw err;
    res = await send(path, useAuth.getState().accessToken, options);
    if (res.status === 401) {
      const again = await toApiError(res);
      endSession(again.code === "SESSION_REVOKED" ? "revoked" : "expired");
      throw again;
    }
  }
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/** Khóa cache của khu Admin: xóa cả nhóm khi đăng xuất/thu hồi để không lộ dữ liệu của tài khoản trước. */
export const adminKeys = { all: ["admin"] as const };
