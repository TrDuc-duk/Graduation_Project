import { ChevronDown, LogOut, Menu, UserCog, Wind } from "lucide-react";
import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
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
import { useAdminLive } from "@/admin/hooks/useAdminLive";
import { cn } from "@/admin/lib/utils";
import type { SseStatus } from "@/hooks/useSse";
import { NAV_ITEMS } from "./nav";

const ROLE_LABEL = { admin: "Quản trị viên", operator: "Vận hành" } as const;

const LIVE: Record<SseStatus, { text: string; tone: string }> = {
  open: { text: "Trực tiếp", tone: "tw:bg-success-soft tw:text-success" },
  connecting: { text: "Đang kết nối", tone: "tw:bg-warning-soft tw:text-warning" },
  reconnecting: { text: "Đang kết nối lại", tone: "tw:bg-warning-soft tw:text-warning" },
  limited: { text: "Realtime tạm tắt", tone: "tw:bg-warning-soft tw:text-warning" },
  paused: { text: "Tạm dừng", tone: "tw:bg-muted tw:text-muted-foreground" },
  closed: { text: "Mất kết nối realtime", tone: "tw:bg-muted tw:text-muted-foreground" },
};

/** Danh sách mục điều hướng theo vai trò; dùng chung cho thanh bên (máy tính) và Sheet (điện thoại). */
function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const user = useAuth((s) => s.user);
  return (
    <nav aria-label="Điều hướng quản trị">
      <ul className="tw:grid tw:gap-1">
        {NAV_ITEMS.filter((item) => hasRole(user, item.roles)).map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  "tw:flex tw:min-h-10 tw:items-center tw:gap-3 tw:rounded-md tw:px-3 tw:text-sm tw:font-medium tw:transition-colors",
                  isActive
                    ? "tw:bg-white/10 tw:text-white"
                    : "tw:text-sidebar-muted tw:hover:bg-white/5 tw:hover:text-sidebar-foreground",
                )
              }
            >
              <Icon className="tw:size-4" aria-hidden="true" />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Brand() {
  return (
    <Link to="/admin" className="tw:flex tw:items-center tw:gap-2 tw:px-3 tw:font-semibold tw:text-white">
      <span className="tw:grid tw:size-8 tw:place-items-center tw:rounded-md tw:bg-sidebar-accent tw:text-[#14532d]">
        <Wind className="tw:size-4" aria-hidden="true" />
      </span>
      Quản trị AQI
    </Link>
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
      <aside className="tw:hidden tw:bg-sidebar tw:py-4 tw:lg:sticky tw:lg:top-0 tw:lg:grid tw:lg:h-dvh tw:lg:content-start tw:lg:gap-6 tw:lg:px-3">
        <Brand />
        <NavList />
      </aside>

      <div className="tw:min-w-0">
        <header className="tw:sticky tw:top-0 tw:z-20 tw:flex tw:h-14 tw:items-center tw:gap-2 tw:border-b tw:bg-card/95 tw:px-4 tw:backdrop-blur">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="tw:lg:hidden" aria-label="Mở menu quản trị">
                <Menu aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="tw:w-64 tw:bg-sidebar tw:p-3 tw:text-sidebar-foreground">
              <SheetHeader className="tw:p-0 tw:pb-4">
                <SheetTitle className="tw:sr-only">Menu quản trị</SheetTitle>
                <SheetDescription className="tw:sr-only">Các trang của khu quản trị</SheetDescription>
                <Brand />
              </SheetHeader>
              <NavList onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>

          <p className="tw:min-w-0 tw:flex-1 tw:truncate tw:text-sm tw:text-muted-foreground" aria-live="polite">
            {NAV_ITEMS.find((i) => (i.end ? pathname === i.to : pathname.startsWith(i.to)))?.label}
          </p>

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

        <main className="tw:mx-auto tw:w-full tw:max-w-7xl tw:p-4 tw:lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
