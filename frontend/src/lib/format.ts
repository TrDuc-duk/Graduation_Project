// Định dạng số và thời gian theo quy ước frontend_design 7: giờ Việt Nam, null hiển thị "—".
// Ngôn ngữ định dạng theo trang công khai đang chọn (vi-VN / en-US); khu quản trị luôn vi-VN (i18n/applyAdminLocale).

export const EMPTY = "—";
const TIME_ZONE = "Asia/Ho_Chi_Minh";

type FormatLang = "vi" | "en";
let lang: FormatLang = "vi";

/** Đổi ngôn ngữ định dạng (gọi từ i18n khi đổi ngôn ngữ hoặc khi vào/ra khu quản trị). */
export function setFormatLocale(next: FormatLang): void {
  lang = next;
}

const locale = () => (lang === "en" ? "en-US" : "vi-VN");

// Intl.DateTimeFormat tạo tốn thời gian: giữ một bộ theo từng ngôn ngữ
const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale()}|${name}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale(), { timeZone: TIME_ZONE, ...options });
    cache.set(key, f);
  }
  return f;
}

const parts = (f: Intl.DateTimeFormat, d: Date) => Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
const DATE_TIME: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };
const MONTH_SHORT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };

/** "15 Oct" (tiếng Anh) — tránh nhầm ngày/tháng của kiểu "10/15" Mỹ. */
const enDay = (d: Date) => {
  const p = parts(fmt("dm", MONTH_SHORT), d);
  return `${p.day} ${p.month}`;
};

/** Số có `digits` chữ số thập phân; null/undefined → "—" (không đổi thành 0). */
export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  return value.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "15/10 14:05:30" (tiếng Anh "15 Oct 14:05:30") theo giờ Việt Nam; null → "—". */
export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return EMPTY;
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const p = parts(fmt("dt", DATE_TIME), d);
  const day = lang === "en" ? enDay(d) : `${p.day}/${p.month}`;
  return `${day} ${p.hour}:${p.minute}:${p.second}`;
}

/** "16/10 14:00" theo giờ Việt Nam (nhãn trục thời gian của khoảng nhiều ngày). */
export function formatDayHour(ms: number): string {
  const d = new Date(ms);
  const p = parts(fmt("dt", DATE_TIME), d);
  const day = lang === "en" ? enDay(d) : `${p.day}/${p.month}`;
  return `${day} ${p.hour}:${p.minute}`;
}

/** "14:05" theo giờ Việt Nam (nhãn trục thời gian). */
export function formatTime(ms: number): string {
  return fmt("t", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** "14:05:30" theo giờ Việt Nam. */
export function formatClock(date: Date): string {
  return fmt("c", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(date);
}

// Mẫu "đã trôi qua" theo ngôn ngữ; {n} là số
const AGO = {
  vi: { s: "{n} giây trước", m: "{n} phút trước", h: "{n} giờ trước", d: "{n} ngày trước" },
  en: { s: "{n}s ago", m: "{n} min ago", h: "{n}h ago", d: "{n}d ago" },
};

/** Khoảng thời gian đã trôi qua: "12 giây trước", "5 phút trước", "2 giờ trước" (tiếng Anh "5 min ago"). */
export function formatAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return EMPTY;
  const w = AGO[lang];
  const say = (pattern: string, n: number) => pattern.replace("{n}", String(n));
  if (seconds < 60) return say(w.s, Math.max(0, Math.round(seconds)));
  if (seconds < 3600) return say(w.m, Math.floor(seconds / 60));
  if (seconds < 86400) return say(w.h, Math.floor(seconds / 3600));
  return say(w.d, Math.floor(seconds / 86400));
}

/** Số giây → "65 phút" / "2 giờ" (mô tả ngưỡng). */
export function formatDuration(seconds: number): string {
  if (lang === "en") return seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${formatNumber(seconds / 3600, 1)} h`;
  return seconds < 3600 ? `${Math.round(seconds / 60)} phút` : `${formatNumber(seconds / 3600, 1)} giờ`;
}
