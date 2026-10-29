import "./admin.css";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, Route, Routes } from "react-router";
import { adminKeys } from "@/admin/api/client";
import { RequireAuth } from "@/admin/auth/guards";
import { onSessionEnd, refreshSession } from "@/admin/auth/session";
import { useAuth } from "@/admin/auth/store";
import { AdminLayout } from "@/admin/components/layout/AdminLayout";
import { EmptyPanel } from "@/admin/components/states";
import { TooltipProvider } from "@/admin/components/ui/tooltip";
import { HomePage } from "@/admin/pages/HomePage";
import { LoginPage } from "@/admin/pages/LoginPage";
import { ProfilePage } from "@/admin/pages/ProfilePage";

export const REFRESH_AHEAD_MS = 60_000; // làm mới chủ động khoảng 1 phút trước khi access token hết hạn

/** Theme Admin chỉ áp khi khu Admin đang mở: gắn `data-admin` lên <body> (portal của dialog/menu nằm trong body). */
function useAdminScope() {
  useEffect(() => {
    document.body.dataset.admin = "";
    return () => {
      delete document.body.dataset.admin;
    };
  }, []);
}

/** Vòng đời phiên: refresh trước khi hết hạn; phiên kết thúc (đăng xuất, thu hồi, ở tab khác) → xóa cache Admin. */
function useSessionLifecycle() {
  const client = useQueryClient();
  const expiresAt = useAuth((s) => s.expiresAt);
  useEffect(() => onSessionEnd(() => client.removeQueries({ queryKey: adminKeys.all })), [client]);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(() => void refreshSession().catch(() => null), Math.max(0, expiresAt - Date.now() - REFRESH_AHEAD_MS));
    return () => clearTimeout(timer);
  }, [expiresAt]);
}

/** Khu quản trị `/admin/*` (chunk riêng, nạp lười): đăng nhập, các trang cần phiên trong AdminLayout. */
export default function AdminApp() {
  useAdminScope();
  useSessionLifecycle();
  return (
    <TooltipProvider>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AdminLayout />}>
            <Route index element={<HomePage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route
              path="*"
              element={
                <EmptyPanel title="Không tìm thấy trang quản trị">
                  <Link to="/admin" className="tw:text-primary tw:underline">Về trang đầu</Link>
                </EmptyPanel>
              }
            />
          </Route>
        </Route>
      </Routes>
    </TooltipProvider>
  );
}
