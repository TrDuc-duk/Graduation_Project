import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN_LANG, toApiError } from "@/api/client";
import { publicKeys } from "@/api/public";
import { Topbar } from "@/components/layout/Topbar";
import i18n, { applyAdminLocale, applyPublicLocale, currentLang, setLang } from "@/i18n";
import enJson from "@/i18n/locales/en.json";
import viJson from "@/i18n/locales/vi.json";
import { formatAge, formatDateTime, formatNumber } from "@/lib/format";
import { mockApi, renderPage } from "@/test/render";
import { OVERVIEW, SCALE, series, station, STATIONS, forecast } from "@/test/fixtures";
import { OverviewPage } from "@/pages/OverviewPage";

vi.mock("@/components/charts/SeriesChart", () => ({ SeriesChart: ({ title }: { title: string }) => <div data-testid="chart">{title}</div> }));

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(() => setLang("vi"));
  window.localStorage.clear();
});

/** Mọi khóa lá, bỏ hậu tố số nhiều (_one/_other) vì tiếng Việt không chia số nhiều. */
function keys(obj: object, prefix = ""): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(obj)) {
    const path = `${prefix}${k.replace(/_(one|other)$/, "")}`;
    if (v && typeof v === "object") keys(v, `${path}.`).forEach((x) => out.add(x));
    else out.add(path);
  }
  return out;
}

describe("Tệp ngôn ngữ", () => {
  it("vi.json và en.json có cùng bộ khóa", () => {
    const a = keys(viJson);
    const b = keys(enJson);
    expect([...a].filter((k) => !b.has(k))).toEqual([]);
    expect([...b].filter((k) => !a.has(k))).toEqual([]);
  });

  it("cùng biến nội suy ở mỗi khóa", () => {
    const vars = (s: string) => [...s.matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    const flat = (obj: object, prefix = ""): [string, string][] =>
      Object.entries(obj).flatMap(([k, v]) => (typeof v === "object" ? flat(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v as string]]));
    const enMap = new Map(flat(enJson).map(([k, v]) => [k.replace(/_(one|other)$/, ""), v]));
    for (const [k, v] of flat(viJson)) expect([k, vars(enMap.get(k) ?? "")]).toEqual([k, vars(v)]);
  });
});

describe("Đổi ngôn ngữ", () => {
  it("mặc định tiếng Việt; bấm EN đổi chữ, lưu lựa chọn, đổi <html lang> và định dạng", async () => {
    expect(currentLang()).toBe("vi");
    renderPage(<Topbar live="open" />, "/");
    expect(screen.getByRole("link", { name: /Tổng quan/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Trực tiếp");
    await userEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByRole("link", { name: /Overview/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    expect(screen.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem("aqi.lang")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(formatNumber(1234.5, 1)).toBe("1,234.5");
    expect(formatDateTime("2026-10-15T07:05:30Z")).toBe("15 Oct 14:05:30");
    expect(formatAge(300)).toBe("5 min ago");
    expect(publicKeys.all).toEqual(["public", "en"]);
  });

  it("tiếng Việt định dạng vi-VN", async () => {
    await act(() => setLang("vi"));
    expect(formatNumber(1234.5, 1)).toBe("1.234,5");
    expect(formatDateTime("2026-10-15T07:05:30Z")).toBe("15/10 14:05:30");
    expect(formatAge(300)).toBe("5 phút trước");
  });

  it("trang công khai gửi Accept-Language theo ngôn ngữ đang chọn và hiện chữ tiếng Anh", async () => {
    await act(() => setLang("en"));
    const api = mockApi({
      "/public/aqi-scale": SCALE, "/public/stations": STATIONS, "/public/overview": OVERVIEW, "/public/stations/ST001": station(),
      "/public/stations/ST001/forecast": forecast(), "/public/stations/ST001/series": series([40]), "/public/ranking": { metric: "aqi", items: [] },
      "/public/stations/ST001/weather": { status: 503, body: { error: { code: "WEATHER_UNAVAILABLE", message: "x" } } },
    }); // fmt: skip
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByRole("heading", { name: "Air quality at Trạm Bách Khoa" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use my location" })).toBeInTheDocument();
    expect(screen.getByText("Station ranking")).toBeInTheDocument();
    const calls = api.mock.calls as unknown as [string, RequestInit | undefined][];
    const langs = calls.map(([, init]) => (init?.headers as Record<string, string> | undefined)?.["Accept-Language"]);
    expect(new Set(langs)).toEqual(new Set(["en"]));
  });

  it("lỗi mạng/máy chủ dự phòng theo ngôn ngữ; Admin luôn tiếng Việt", async () => {
    await act(() => setLang("en"));
    expect(ADMIN_LANG).toBe("vi");
    const res = () => new Response("oops", { status: 500 });
    expect((await toApiError(res(), currentLang())).message).toBe("Server error (500)");
    expect((await toApiError(res())).message).toBe("Lỗi máy chủ (500)"); // mặc định của Admin
    applyAdminLocale();
    expect(document.documentElement.lang).toBe("vi");
    expect(formatNumber(1234.5, 1)).toBe("1.234,5");
    applyPublicLocale();
    expect(formatNumber(1234.5, 1)).toBe("1,234.5");
  });

  it("không đọc/ghi được localStorage (chế độ riêng tư) vẫn đổi được ngôn ngữ trong phiên", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await act(() => setLang("en"));
    expect(i18n.language).toBe("en");
    vi.restoreAllMocks();
  });
});

describe("Không còn chuỗi chưa dịch", () => {
  it("mọi chữ trong tiếng Anh khác khóa (không rơi về tên khóa)", async () => {
    await act(() => setLang("en"));
    const flat = (obj: object, prefix = ""): string[] =>
      Object.entries(obj).flatMap(([k, v]) => (typeof v === "object" ? flat(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
    for (const key of flat(viJson)) expect(i18n.t(key, { count: 2 })).not.toBe(key);
    await waitFor(() => expect(currentLang()).toBe("en"));
  });
});
