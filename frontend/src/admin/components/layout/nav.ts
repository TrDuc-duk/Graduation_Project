import { BellRing, BrainCircuit, Database, FileClock, Inbox, LayoutDashboard, type LucideIcon, RadioTower, Router, ScrollText, ServerCog, SlidersHorizontal, UserCog, Users } from "lucide-react";
import type { Role } from "@/admin/auth/store";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[]; // vai trò thấy mục này (backend vẫn kiểm tra quyền)
  end?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ALL: Role[] = ["admin", "operator"];

/** Các trang Admin theo nhóm chức năng (P7: operator không thấy Người dùng, Cấu hình; thao tác chỉ-admin khác ẩn trong trang). */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Giám sát",
    items: [
      { to: "/admin", label: "Tổng quan", icon: LayoutDashboard, roles: ALL, end: true },
      { to: "/admin/alerts", label: "Cảnh báo", icon: BellRing, roles: ALL },
    ],
  },
  {
    label: "Thiết bị",
    items: [
      { to: "/admin/devices/pending", label: "Chờ duyệt", icon: Inbox, roles: ALL },
      { to: "/admin/nodes", label: "Node", icon: RadioTower, roles: ALL },
      { to: "/admin/gateways", label: "Gateway", icon: Router, roles: ALL },
    ],
  },
  {
    label: "Dữ liệu & dự báo",
    items: [
      { to: "/admin/forecast", label: "AI / Dự báo", icon: BrainCircuit, roles: ALL },
      { to: "/admin/data", label: "Dữ liệu", icon: Database, roles: ALL },
      { to: "/admin/telemetry-logs", label: "Nhật ký telemetry", icon: ScrollText, roles: ALL },
    ],
  },
  {
    label: "Vận hành",
    items: [
      { to: "/admin/system", label: "Hệ thống", icon: ServerCog, roles: ALL },
      { to: "/admin/logs", label: "Nhật ký thao tác", icon: FileClock, roles: ALL },
      { to: "/admin/users", label: "Người dùng", icon: Users, roles: ["admin"] },
      { to: "/admin/config", label: "Cấu hình", icon: SlidersHorizontal, roles: ["admin"] },
    ],
  },
  { label: "Cá nhân", items: [{ to: "/admin/profile", label: "Tài khoản & phiên", icon: UserCog, roles: ALL }] },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Nhóm và mục ứng với đường dẫn hiện tại (cho breadcrumb); trang chi tiết thuộc mục cha của nó. */
export function locate(pathname: string): { group: NavGroup; item: NavItem } | null {
  for (const group of NAV_GROUPS) {
    const item = group.items.find((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`)));
    if (item) return { group, item };
  }
  return null;
}
