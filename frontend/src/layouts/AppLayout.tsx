import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { Topbar } from "@/components/layout/Topbar";
import { usePublicLive } from "@/hooks/usePublicLive";
import { applyPublicLocale } from "@/i18n";

// Ảnh nền: "Hanoi Panoramic", Ilovemcribs, CC BY 4.0 (Wikimedia Commons); đã cắt và nén WebP, giấy phép yêu cầu ghi nguồn
const PHOTO = {
  title: "Hanoi Panoramic",
  author: "Ilovemcribs",
  license: "CC BY 4.0",
  page: "https://commons.wikimedia.org/wiki/File:Hanoi_Panoramic.jpg",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
};

/** Khung chung của mọi trang công khai: ảnh thành phố làm nền cố định phía sau, topbar trên cùng, nội dung ở giữa,
 * chân trang ghi nguồn ảnh; một kết nối SSE công khai cho cả layout, các trang đọc trạng thái qua `useLive()`. */
export function AppLayout() {
  const { t } = useTranslation(); // vẽ lại khi đổi ngôn ngữ
  applyPublicLocale(); // trước khi các trang con định dạng số/ngày (Admin đặt lại tiếng Việt)
  const live = usePublicLive();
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
