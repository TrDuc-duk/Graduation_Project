import { BellRing, ChevronDown, ChevronRight, LogOut, Menu, UserCog, Wind, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAdminQuery } from "@/admin/api/hooks";
import type { AlertPage, Pending } from "@/admin/api/types";
import { logout } from "@/admin/auth/session";
import { hasRole, useAuth } from "@/admin/auth/store";
import { Button } from "@/admin/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/admin/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/admin/components/ui/sheet";
import { useAlertToast } from "@/admin/hooks/alertToast";
import { useAdminLive } from "@/admin/hooks/useAdminLive";
import { cn } from "@/admin/lib/utils";
import type { SseStatus } from "@/hooks/useSse";
import { locate, NAV_GROUPS } from "./nav";

const ROLE_LABEL = { admin: "Quản trị viên", operator: "Vận hành" } as const;

const LIVE: Record<SseStatus, { text: string; tone: string }> = {
  open: { text: "Trực tiếp", tone: "tw:bg-success-soft tw:text-success" },
  connecting: { text: "Đang kết nối", tone: "tw:bg-warning-soft tw:text-warning" },
  reconnecting: { text: "Đang kết nối lại", tone: "tw:bg-warning-soft tw:text-warning" },
  limited: { text: "Realtime tạm tắt", tone: "tw:bg-warning-soft tw:text-warning" },
  paused: { text: "Tạm dừng", tone: "tw:bg-muted tw:text-muted-foreground" },
  closed: { text: "Mất kết nối realtime", tone: "tw:bg-muted tw:text-muted-foreground" },
};

/** Số thiết bị chờ duyệt cho huy hiệu ở mục "Chờ duyệt" (dùng chung cache với trang Chờ duyệt). */
function usePendingCount(): number {
  const q = useAdminQuery<Pending>("pending", "/admin/devices/pending");
  return q.data ? q.data.gateways.length + q.data.nodes.length : 0;
}

/** Số cảnh báo chưa đóng (và có cảnh báo nghiêm trọng không) cho huy hiệu ở mục "Cảnh báo". */
function useOpenAlerts(): { count: number; critical: boolean } {
  const q = useAdminQuery<AlertPage>("alerts", "/admin/alerts?status=active&page_size=1");
  return { count: q.data?.total ?? 0, critical: Boolean(q.data?.open_by_severity.critical) };
}

/** Huy hiệu số cạnh mục điều hướng (kèm chữ cho trình đọc màn hình). */
function NavBadge({ count, label, danger }: { count: number; label: string; danger?: boolean }) {
  if (count <= 0) return null;
  return (
    <span className={cn("tw:rounded-full tw:px-1.5 tw:text-xs tw:font-semibold tw:tabular-nums", danger ? "tw:bg-danger-soft tw:text-destructive" : "tw:bg-warning-soft tw:text-warning")}>
      {count}<span className="tw:sr-only"> {label}</span>
    </span>
  );
}

/** Điều hướng theo nhóm chức năng, lọc theo vai trò; dùng chung cho thanh bên (máy tính) và Sheet (điện thoại). */
function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const user = useAuth((s) => s.user);
  const pending = usePendingCount();
  const alerts = useOpenAlerts();
  return (
    <nav aria-label="Điều hướng quản trị" className="tw:grid tw:gap-5">
      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((item) => hasRole(user, item.roles));
        if (items.length === 0) return null;
        return (
          <div key={group.label} className="tw:grid tw:gap-1">
            <p className="tw:px-3 tw:text-xs tw:font-medium tw:text-muted-foreground">{group.label}</p>
            <ul className="tw:grid tw:gap-0.5">
              {items.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    end={end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        "tw:relative tw:flex tw:min-h-9 tw:items-center tw:gap-3 tw:rounded-md tw:px-3 tw:text-sm tw:transition-colors tw:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40",
                        isActive
                          ? "tw:bg-primary-soft tw:font-semibold tw:text-primary tw:before:absolute tw:before:inset-y-1.5 tw:before:left-0 tw:before:w-0.5 tw:before:rounded-full tw:before:bg-primary"
                          : "tw:text-foreground/80 tw:hover:bg-muted tw:hover:text-foreground",
                      )
                    }
                  >
                    <Icon className="tw:size-4 tw:shrink-0" aria-hidden="true" />
                    <span className="tw:flex-1 tw:truncate">{label}</span>
                    {to === "/admin/devices/pending" && <NavBadge count={pending} label="thiết bị đang chờ" />}
                    {to === "/admin/alerts" && <NavBadge count={alerts.count} label="cảnh báo đang mở" danger={alerts.critical} />}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <Link to="/admin" className="tw:flex tw:items-center tw:gap-2 tw:px-3 tw:font-semibold">
      <span className="tw:grid tw:size-8 tw:place-items-center tw:rounded-md tw:bg-primary tw:text-primary-foreground">
        <Wind className="tw:size-4" aria-hidden="true" />
      </span>
      Quản trị AQI
    </Link>
  );
}

/** Breadcrumb "Nhóm / Trang" ở thanh trên; trang chi tiết thêm liên kết về danh sách. */
function Breadcrumb({ pathname }: { pathname: string }) {
  const here = locate(pathname);
  if (!here) return <span className="tw:flex-1" />;
  const detail = pathname !== here.item.to;
  return (
    <nav aria-label="Vị trí hiện tại" className="tw:min-w-0 tw:flex-1">
      <ol className="tw:flex tw:items-center tw:gap-1.5 tw:truncate tw:text-sm tw:text-muted-foreground">
        <li className="tw:hidden tw:sm:block">{here.group.label}</li>
        <li className="tw:hidden tw:sm:block" aria-hidden="true"><ChevronRight className="tw:size-3.5" /></li>
        <li className="tw:truncate">
          {detail ? (
            <Link to={here.item.to} className="tw:hover:text-foreground tw:hover:underline">{here.item.label}</Link>
          ) : (
            <span aria-current="page" className="tw:font-medium tw:text-foreground">{here.item.label}</span>
          )}
        </li>
        {detail && (
          <>
            <li aria-hidden="true"><ChevronRight className="tw:size-3.5" /></li>
            <li aria-current="page" className="tw:font-medium tw:text-foreground">Chi tiết</li>
          </>
        )}
      </ol>
    </nav>
  );
}

/**
 * Khung khu quản trị: thanh bên (lọc mục theo vai trò; điện thoại thu vào nút ☰), thanh trên có trạng thái realtime
 * và menu tài khoản, một kết nối `/stream/admin` cho cả khu.
 */
export function AdminLayout() {
  const user = useAuth((s) => s.user);
  const live = useAdminLive();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();

  return (
    <div className="admin-root tw:min-h-dvh tw:bg-background tw:text-foreground tw:lg:grid tw:lg:grid-cols-[15rem_1fr]">
      <aside className="tw:hidden tw:border-r tw:bg-card tw:py-4 tw:lg:sticky tw:lg:top-0 tw:lg:grid tw:lg:h-dvh tw:lg:content-start tw:lg:gap-6 tw:lg:overflow-y-auto tw:lg:px-3">
        <Brand />
        <NavList />
      </aside>

      <div className="tw:min-w-0">
        <header className="tw:sticky tw:top-0 tw:z-20 tw:flex tw:h-14 tw:items-center tw:gap-2 tw:border-b tw:bg-card tw:px-4 tw:lg:px-6">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="tw:lg:hidden" aria-label="Mở menu quản trị">
                <Menu aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="tw:w-64 tw:overflow-y-auto tw:bg-card tw:p-3">
              <SheetHeader className="tw:p-0 tw:pb-4">
                <SheetTitle className="tw:sr-only">Menu quản trị</SheetTitle>
                <SheetDescription className="tw:sr-only">Các trang của khu quản trị</SheetDescription>
                <Brand />
              </SheetHeader>
              <NavList onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>

          <Breadcrumb pathname={pathname} />

          <span role="status" className={cn("tw:inline-flex tw:items-center tw:gap-2 tw:rounded-full tw:px-3 tw:py-1 tw:text-xs tw:font-semibold", LIVE[live].tone)}>
            <span className="tw:size-2 tw:rounded-full tw:bg-current" aria-hidden="true" />
            <span className="tw:hidden tw:sm:inline">{LIVE[live].text}</span>
            <span className="tw:sr-only tw:sm:hidden">{LIVE[live].text}</span>
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="tw:gap-1 tw:px-2" aria-label="Menu tài khoản">
                <span className="tw:max-w-32 tw:truncate">{user?.username}</span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="tw:w-56">
              <DropdownMenuLabel>
                <span className="tw:block tw:truncate">{user?.full_name ?? user?.username}</span>
                <span className="tw:text-xs tw:font-normal tw:text-muted-foreground">{user ? ROLE_LABEL[user.role] : ""}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/admin/profile">
                  <UserCog aria-hidden="true" /> Tài khoản & phiên
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void logout()}>
                <LogOut aria-hidden="true" /> Đăng xuất
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <main className="tw:mx-auto tw:w-full tw:max-w-7xl tw:px-4 tw:py-5 tw:lg:px-8 tw:lg:py-7">
          <Outlet />
        </main>
        <AlertToast />
      </div>
    </div>
  );
}

const TOAST_MS = 10_000;

/** Thông báo nổi khi có cảnh báo mới (SSE `alert_opened`); tự ẩn sau 10 giây, có liên kết tới chi tiết. */
function AlertToast() {
  const toast = useAlertToast((s) => s.toast);
  const dismiss = useAlertToast((s) => s.dismiss);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(dismiss, TOAST_MS);
    return () => clearTimeout(t);
  }, [toast, dismiss]);
  if (!toast) return null;
  const critical = toast.severity === "critical";
  return (
    <div role={critical ? "alert" : "status"} className="tw:fixed tw:right-4 tw:bottom-4 tw:z-50 tw:flex tw:w-[min(24rem,calc(100vw-2rem))] tw:items-start tw:gap-3 tw:rounded-lg tw:border tw:bg-card tw:p-4 tw:shadow-lg">
      <BellRing className={cn("tw:mt-0.5 tw:size-5 tw:shrink-0", critical ? "tw:text-destructive" : "tw:text-warning")} aria-hidden="true" />
      <div className="tw:min-w-0 tw:flex-1 tw:text-sm">
        <p className="tw:font-semibold">{critical ? "Cảnh báo nghiêm trọng mới" : "Cảnh báo mới"}</p>
        <p className="tw:mt-0.5 tw:text-muted-foreground">{toast.message}</p>
        <Link to={`/admin/alerts?alert=${toast.alert_id}`} onClick={dismiss} className="tw:mt-2 tw:inline-block tw:font-medium tw:text-primary tw:hover:underline">Xem chi tiết</Link>
      </div>
      <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label="Đóng thông báo"><X aria-hidden="true" /></Button>
    </div>
  );
}
