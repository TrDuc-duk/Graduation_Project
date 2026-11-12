import { useTranslation } from "react-i18next";
import { Compass } from "lucide-react";
import { lazy, Suspense } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import { EmptyState } from "@/components/common/EmptyState";
import { AppLayout } from "@/layouts/AppLayout";
import { OverviewPage } from "@/pages/OverviewPage";

// Mỗi trang nặng một chunk riêng (Leaflet chỉ nạp ở Bản đồ; frontend_design 4)
const MapPage = lazy(() => import("@/pages/MapPage").then((m) => ({ default: m.MapPage })));
const HistoryPage = lazy(() => import("@/pages/HistoryPage").then((m) => ({ default: m.HistoryPage })));
const DataApiPage = lazy(() => import("@/pages/DataApiPage").then((m) => ({ default: m.DataApiPage })));
// Khu quản trị: chunk riêng (Tailwind/shadcn chỉ nạp khi vào /admin), không dùng layout công khai
const AdminApp = lazy(() => import("@/admin/AdminApp"));

/** Định tuyến: trang công khai (Tổng quan, Bản đồ, Lịch sử, API dữ liệu) và khu quản trị /admin; đường dẫn lạ → không tìm thấy. */
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="admin/*" element={<Lazy><AdminApp /></Lazy>} />
        <Route element={<AppLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="map" element={<Lazy><MapPage /></Lazy>} />
          <Route path="history" element={<Lazy><HistoryPage /></Lazy>} />
          <Route path="data" element={<Lazy><DataApiPage /></Lazy>} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

/** Khung chờ trong lúc tải chunk của trang. */
function Lazy({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return <Suspense fallback={<div className="skeleton skeleton--chart" aria-busy="true" aria-label={t("common.loadingPage")} />}>{children}</Suspense>;
}

/** Đường dẫn không tồn tại. */
function NotFound() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={Compass}
      title={t("notFound.title")}
      action={
        <Link to="/" className="btn btn--primary">
          {t("notFound.back")}
        </Link>
      }
    >
      {t("notFound.body")}
    </EmptyState>
  );
}
