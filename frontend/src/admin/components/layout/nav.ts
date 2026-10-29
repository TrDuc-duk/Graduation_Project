import { LayoutDashboard, type LucideIcon, UserCog } from "lucide-react";
import type { Role } from "@/admin/auth/store";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[]; // vai trò thấy mục này (backend vẫn kiểm tra quyền)
  end?: boolean;
}

/** Các trang Admin đã có (chỉ liệt kê route đã triển khai, không có link tới trang chưa làm). */
export const NAV_ITEMS: NavItem[] = [
  { to: "/admin", label: "Tổng quan", icon: LayoutDashboard, roles: ["admin", "operator"], end: true },
  { to: "/admin/profile", label: "Tài khoản & phiên", icon: UserCog, roles: ["admin", "operator"] },
];
