import { ShieldAlert } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { Skeleton } from "@/admin/components/ui/skeleton";
import { restoreSession } from "./session";
import { hasRole, type Role, useAuth } from "./store";

/** `next` chỉ được là route nội bộ của khu Admin (chặn chuyển hướng ra ngoài site: //evil.com, https://…). */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/admin") || next.startsWith("//") || next.includes("://") || next.includes("\\")) {
    return "/admin";
  }
  return next.startsWith("/admin/login") ? "/admin" : next;
}

/** Route cần đăng nhập: chưa rõ phiên → khôi phục bằng cookie; không có phiên → /admin/login?next=…. */
export function RequireAuth() {
  const status = useAuth((s) => s.status);
  const location = useLocation();
  useEffect(() => {
    if (status === "unknown") void restoreSession();
  }, [status]);
  if (status === "unknown") {
    return (
      <div className="tw:grid tw:min-h-dvh tw:place-items-center" aria-busy="true" aria-label="Đang khôi phục phiên đăng nhập">
        <Skeleton className="tw:h-8 tw:w-48" />
      </div>
    );
  }
  if (status === "anonymous") {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/admin/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Ẩn nội dung với vai trò không đủ quyền (chỉ cho gọn; backend vẫn trả 403 khi gọi API). */
export function RoleGuard({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const user = useAuth((s) => s.user);
  if (hasRole(user, roles)) return <>{children}</>;
  return (
    <section role="alert" className="tw:mx-auto tw:mt-10 tw:grid tw:max-w-md tw:justify-items-center tw:gap-3 tw:text-center">
      <ShieldAlert className="tw:size-10 tw:text-warning" aria-hidden="true" />
      <h1 className="tw:text-lg tw:font-semibold">Không có quyền truy cập</h1>
      <p className="tw:text-sm tw:text-muted-foreground">Trang này chỉ dành cho vai trò quản trị viên (admin).</p>
    </section>
  );
}
