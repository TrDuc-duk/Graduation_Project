import { create } from "zustand";

// Phiên đăng nhập Admin (FE2: Zustand, quyết định 29/10/2026). Access token CHỈ nằm trong bộ nhớ (không
// localStorage/sessionStorage); refresh token là cookie HttpOnly do backend đặt, frontend không đọc được.

export type Role = "admin" | "operator";

export interface AdminUser {
  id: number;
  username: string;
  full_name: string | null;
  role: Role;
}

/** unknown: chưa thử khôi phục phiên (vừa tải trang); authenticated; anonymous: chưa/không còn đăng nhập. */
export type AuthStatus = "unknown" | "authenticated" | "anonymous";

/** Lý do phiên kết thúc, để trang đăng nhập báo cho người dùng. */
export type EndReason = "logout" | "revoked" | "expired" | "password_changed";

interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  expiresAt: number | null; // ms epoch
  user: AdminUser | null;
  generation: number; // tăng mỗi lần có token mới: tab chờ khóa refresh biết tab khác đã refresh xong
  endReason: EndReason | null;
  setSession: (token: string, expiresAt: string | number, user: AdminUser) => void;
  endSession: (reason: EndReason | null) => void;
}

export const useAuth = create<AuthState>((set) => ({
  status: "unknown",
  accessToken: null,
  expiresAt: null,
  user: null,
  generation: 0,
  endReason: null,
  setSession: (token, expiresAt, user) =>
    set((s) => ({
      status: "authenticated",
      accessToken: token,
      expiresAt: typeof expiresAt === "number" ? expiresAt : Date.parse(expiresAt),
      user,
      generation: s.generation + 1,
      endReason: null,
    })),
  endSession: (reason) =>
    set((s) => ({
      status: "anonymous",
      accessToken: null,
      expiresAt: null,
      user: null,
      generation: s.generation + 1,
      endReason: reason,
    })),
}));

/** Vai trò có quyền: `admin` làm được mọi thứ; `operator` theo P7 (backend vẫn là nơi kiểm tra quyền thật). */
export function hasRole(user: AdminUser | null, roles: Role[]): boolean {
  return Boolean(user && roles.includes(user.role));
}
