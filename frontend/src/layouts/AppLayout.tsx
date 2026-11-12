import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { Topbar } from "@/components/layout/Topbar";
import { usePublicLive } from "@/hooks/usePublicLive";
import { applyPublicLocale } from "@/i18n";

/** Khung chung của mọi trang: topbar cố định phía trên, nội dung trang ở giữa; một kết nối SSE công khai cho cả
 * layout, các trang đọc trạng thái qua `useLive()`. */
export function AppLayout() {
  useTranslation(); // vẽ lại khi đổi ngôn ngữ
  applyPublicLocale(); // trước khi các trang con định dạng số/ngày (Admin đặt lại tiếng Việt)
  const live = usePublicLive();
  return (
    <>
      <Topbar live={live.status} />
      <div className="page">
        <Outlet context={live} />
      </div>
    </>
  );
}
