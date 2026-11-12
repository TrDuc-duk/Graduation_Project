// Song ngữ VI/EN cho trang công khai (Admin giữ tiếng Việt). Ngôn ngữ đang chọn quyết định chữ giao diện,
// header Accept-Language gửi backend (nhãn mức AQI, thông điệp lỗi do backend dịch) và cách định dạng số/ngày.
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { setFormatLocale } from "@/lib/format";
import en from "./locales/en.json";
import vi from "./locales/vi.json";

export type Lang = "vi" | "en";
export const LANGS: Lang[] = ["vi", "en"];
const STORAGE_KEY = "aqi.lang";

/** Ngôn ngữ đã lưu ở trình duyệt; không có/không đọc được (chế độ riêng tư, chặn lưu trữ) → tiếng Việt. */
function storedLang(): Lang {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === "en" || v === "vi" ? v : "vi";
  } catch {
    return "vi";
  }
}

void i18n.use(initReactI18next).init({
  resources: { vi: { translation: vi }, en: { translation: en } },
  lng: storedLang(),
  fallbackLng: "vi",
  initAsync: false, // tài nguyên có sẵn trong bundle: khởi tạo đồng bộ, lần vẽ đầu đã đúng ngôn ngữ
  interpolation: { escapeValue: false }, // React tự thoát ký tự
  returnNull: false,
});

/** Ngôn ngữ giao diện công khai đang chọn. */
export function currentLang(): Lang {
  return i18n.language === "en" ? "en" : "vi";
}

/** Áp ngôn ngữ cho trang công khai: thẻ <html lang>, định dạng số/ngày. Admin gọi `applyAdminLocale` thay thế. */
export function applyPublicLocale(): void {
  const lang = currentLang();
  document.documentElement.lang = lang;
  setFormatLocale(lang);
}

/** Khu quản trị luôn tiếng Việt, kể cả khi trang công khai đang chọn tiếng Anh. */
export function applyAdminLocale(): void {
  document.documentElement.lang = "vi";
  setFormatLocale("vi");
}

/** Đổi ngôn ngữ và lưu lựa chọn (lỗi lưu trữ thì vẫn đổi trong phiên này). */
export async function setLang(lang: Lang): Promise<void> {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* trình duyệt chặn lưu trữ: chỉ đổi trong phiên */
  }
  await i18n.changeLanguage(lang);
  applyPublicLocale();
}

export default i18n;
