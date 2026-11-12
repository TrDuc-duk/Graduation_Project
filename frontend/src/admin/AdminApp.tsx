import { applyAdminLocale } from "@/i18n";
import "./admin.css";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, Route, Routes } from "react-router";
import { adminKeys } from "@/admin/api/client";
import { RequireAuth, RoleGuard } from "@/admin/auth/guards";
import { onSessionEnd, refreshSession } from "@/admin/auth/session";
import { useAuth } from "@/admin/auth/store";
import { AdminLayout } from "@/admin/components/layout/AdminLayout";
import { EmptyPanel } from "@/admin/components/states";
import { TooltipProvider } from "@/admin/components/ui/tooltip";
import { AlertsPage } from "@/admin/pages/AlertsPage";
import { AuditLogsPage } from "@/admin/pages/AuditLogsPage";
import { ConfigPage } from "@/admin/pages/ConfigPage";
import { DataPage } from "@/admin/pages/DataPage";
import { ForecastPage } from "@/admin/pages/ForecastPage";
import { GatewayDetailPage, GatewaysPage } from "@/admin/pages/GatewaysPage";
import { LoginPage } from "@/admin/pages/LoginPage";
import { NodeDetailPage } from "@/admin/pages/NodeDetailPage";
import { NodesPage } from "@/admin/pages/NodesPage";
import { OverviewPage } from "@/admin/pages/OverviewPage";
import { PendingPage } from "@/admin/pages/PendingPage";
import { ProfilePage } from "@/admin/pages/ProfilePage";
import { SystemPage } from "@/admin/pages/SystemPage";
import { TelemetryLogsPage } from "@/admin/pages/TelemetryLogsPage";
import { UsersPage } from "@/admin/pages/UsersPage";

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
  applyAdminLocale(); // khu quản trị luôn tiếng Việt, kể cả khi trang công khai đang chọn tiếng Anh
  useAdminScope();
  useSessionLifecycle();
  return (
    <TooltipProvider>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AdminLayout />}>
            <Route index element={<OverviewPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="devices/pending" element={<PendingPage />} />
            <Route path="nodes" element={<NodesPage />} />
            <Route path="nodes/:id" element={<NodeDetailPage />} />
            <Route path="gateways" element={<GatewaysPage />} />
            <Route path="gateways/:id" element={<GatewayDetailPage />} />
            <Route path="forecast" element={<ForecastPage />} />
            <Route path="data" element={<DataPage />} />
            <Route path="telemetry-logs" element={<TelemetryLogsPage />} />
            <Route path="system" element={<SystemPage />} />
            <Route path="logs" element={<AuditLogsPage />} />
            <Route path="users" element={<RoleGuard roles={["admin"]}><UsersPage /></RoleGuard>} />
            <Route path="config" element={<RoleGuard roles={["admin"]}><ConfigPage /></RoleGuard>} />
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
