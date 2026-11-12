import { ADMIN_LANG, API_BASE, ApiError, toApiError } from "@/api/client";
import { type AdminUser, type EndReason, useAuth } from "./store";

// Refresh/đăng nhập/đăng xuất (frontend_design 5.3, backend_design 11.7, R20, R33).
// Một tab refresh tại một thời điểm: navigator.locks; token mới phát cho tab khác qua BroadcastChannel.
// Thiếu Web Locks/BroadcastChannel thì vẫn chạy: backend có ân hạn 30 giây cho hai refresh trùng nhau.

const LOCK = "aqi-auth-refresh";
const LOCK_WAIT_MS = 15_000; // tab giữ khóa bị treo/đóng: thôi chờ, tự refresh (backend chịu được nhờ ân hạn)
const CHANNEL = "aqi-auth";

interface TokenBody {
  access_token: string;
  expires_at: string;
  user: AdminUser;
}

type Message =
  | { type: "token"; token: string; expiresAt: number; user: AdminUser }
  | { type: "end"; reason: EndReason | null };

const channel: BroadcastChannel | null = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
const endListeners = new Set<(reason: EndReason | null) => void>();

channel?.addEventListener("message", (e: MessageEvent<Message>) => {
  const msg = e.data;
  if (msg.type === "token") useAuth.getState().setSession(msg.token, msg.expiresAt, msg.user);
  if (msg.type === "end") finishLocally(msg.reason);
});

/** Đăng ký việc dọn dẹp khi phiên kết thúc (xóa cache Admin, đóng SSE); trả hàm hủy. */
export function onSessionEnd(fn: (reason: EndReason | null) => void): () => void {
  endListeners.add(fn);
  return () => endListeners.delete(fn);
}

function finishLocally(reason: EndReason | null) {
  useAuth.getState().endSession(reason);
  for (const fn of endListeners) fn(reason);
}

/** Kết thúc phiên ở tab này và mọi tab khác (thu hồi, hết hạn, đăng xuất). */
export function endSession(reason: EndReason | null) {
  finishLocally(reason);
  channel?.postMessage({ type: "end", reason } satisfies Message);
}

function accept(body: TokenBody) {
  const expiresAt = Date.parse(body.expires_at);
  useAuth.getState().setSession(body.access_token, expiresAt, body.user);
  channel?.postMessage({ type: "token", token: body.access_token, expiresAt, user: body.user } satisfies Message);
}

async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${API_BASE}/auth${path}`, {
      credentials: "include", // cookie refresh (HttpOnly, Path=/api/v1/auth)
      ...init,
      headers: { "Accept-Language": ADMIN_LANG, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError("Không kết nối được tới máy chủ", "NETWORK", true);
  }
}

/** Đăng nhập; lỗi (sai mật khẩu, bị khóa 423 kèm `locked_until`, quá nhiều lần) → ApiError. */
export async function login(username: string, password: string): Promise<AdminUser> {
  const res = await authFetch("/login", { method: "POST", body: JSON.stringify({ username, password }) });
  if (!res.ok) throw await toApiError(res);
  const body = (await res.json()) as TokenBody;
  accept(body);
  return body.user;
}

let inflight: Promise<boolean> | null = null;

/**
 * Lấy access token mới bằng cookie refresh, một lần cho mọi lời gọi đồng thời trong tab và một tab tại một thời
 * điểm. Sau khi giành được khóa, nếu tab khác vừa refresh xong (thế hệ token đổi) thì dùng luôn token đó.
 * Trả false khi không còn phiên (refresh bị từ chối).
 */
export function refreshSession(): Promise<boolean> {
  if (inflight) return inflight;
  const startGen = useAuth.getState().generation;
  const run = async (): Promise<boolean> => {
    const s = useAuth.getState();
    if (s.generation !== startGen && s.accessToken) return true; // tab khác đã refresh trong lúc chờ khóa
    const res = await authFetch("/refresh", { method: "POST" });
    if (res.ok) {
      accept((await res.json()) as TokenBody);
      return true;
    }
    const err = await toApiError(res);
    if (err.offline || res.status >= 500) throw err; // lỗi mạng/máy chủ: không coi là hết phiên
    endSession(err.code === "SESSION_REVOKED" ? "revoked" : "expired");
    return false;
  };
  inflight = withLock(run).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return fn();
  try {
    return await locks.request(LOCK, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, fn);
  } catch (err) {
    if ((err as Error).name === "TimeoutError" || (err as Error).name === "AbortError") return fn();
    throw err;
  }
}

/** Tải lại trang / mở khu Admin: thử khôi phục phiên bằng cookie trước khi hiện trang. */
export async function restoreSession(): Promise<void> {
  try {
    if (!(await refreshSession())) useAuth.getState().endSession(null);
  } catch {
    useAuth.getState().endSession(null); // máy chủ không phản hồi: về đăng nhập, người dùng thử lại
  }
}

/** Đăng xuất: thu hồi phiên ở backend (bỏ qua lỗi mạng), rồi kết thúc phiên trên mọi tab. */
export async function logout(): Promise<void> {
  const token = useAuth.getState().accessToken;
  if (token) await authFetch("/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  endSession("logout");
}
