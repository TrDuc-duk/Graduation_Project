import { useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { Topbar } from "@/components/layout/Topbar";
import { usePublicLive } from "@/hooks/usePublicLive";
import { applyPublicLocale } from "@/i18n";

// Ảnh nền: "A Beam Through the Darkness – Son Doong Cave", Trantuanviet, CC BY-SA 4.0 (Wikimedia Commons).
// Bản trong repo đã thu nhỏ và nén WebP: vẫn theo CC BY-SA 4.0, giấy phép yêu cầu ghi tác giả và ghi rõ đã chỉnh sửa.
const PHOTO = {
  title: "A Beam Through the Darkness – Son Doong Cave",
  author: "Trantuanviet",
  license: "CC BY-SA 4.0",
  page: "https://commons.wikimedia.org/wiki/File:A_Beam_Through_the_Darkness_-_Son_Doong_Cave.jpg",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
};

/** Khung chung của mọi trang công khai: ảnh hang Sơn Đoòng làm nền cố định phía sau, topbar trên cùng, nội dung ở giữa,
 * chân trang ghi nguồn ảnh; một kết nối SSE công khai cho cả layout, các trang đọc trạng thái qua `useLive()`. */
export function AppLayout() {
  const { t } = useTranslation(); // vẽ lại khi đổi ngôn ngữ
  applyPublicLocale(); // trước khi các trang con định dạng số/ngày (Admin đặt lại tiếng Việt)
  const live = usePublicLive();
  // Trang công khai dùng cỡ chữ gốc 16px (khu quản trị giữ 15px): gắn class lên <html> vì rem tính theo thẻ gốc
  useLayoutEffect(() => {
    document.documentElement.classList.add("public-root");
    return () => document.documentElement.classList.remove("public-root");
  }, []);
  return (
    <div className="public-shell">
      <div className="city-bg" aria-hidden="true" />
      <Topbar live={live.status} />
      <div className="page">
        <Outlet context={live} />
      </div>
      <footer className="site-foot">
        <a href={PHOTO.page} target="_blank" rel="noreferrer">
          {t("weather.photoCredit", { title: PHOTO.title, author: PHOTO.author })}
        </a>
        {" · "}
        <a href={PHOTO.licenseUrl} target="_blank" rel="noreferrer license">{PHOTO.license}</a>
      </footer>
    </div>
  );
}
