import { BrainCircuit, FileClock, Inbox, LayoutDashboard, type LucideIcon, RadioTower, Router, ScrollText, ServerCog, UserCog } from "lucide-react";
import type { Role } from "@/admin/auth/store";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[]; // vai trò thấy mục này (backend vẫn kiểm tra quyền)
  end?: boolean;
}

const ALL: Role[] = ["admin", "operator"];

/** Các trang Admin (P7: mọi trang đều xem được bởi admin và operator; thao tác chỉ-admin ẩn trong trang). */
export const NAV_ITEMS: NavItem[] = [
  { to: "/admin", label: "Tổng quan", icon: LayoutDashboard, roles: ALL, end: true },
  { to: "/admin/devices/pending", label: "Chờ duyệt", icon: Inbox, roles: ALL },
  { to: "/admin/nodes", label: "Node", icon: RadioTower, roles: ALL },
  { to: "/admin/gateways", label: "Gateway", icon: Router, roles: ALL },
  { to: "/admin/forecast", label: "AI / Dự báo", icon: BrainCircuit, roles: ALL },
  { to: "/admin/telemetry-logs", label: "Nhật ký telemetry", icon: ScrollText, roles: ALL },
  { to: "/admin/system", label: "Hệ thống", icon: ServerCog, roles: ALL },
  { to: "/admin/logs", label: "Nhật ký thao tác", icon: FileClock, roles: ALL },
  { to: "/admin/profile", label: "Tài khoản & phiên", icon: UserCog, roles: ALL },
];
