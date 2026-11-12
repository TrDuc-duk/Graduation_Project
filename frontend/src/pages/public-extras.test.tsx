import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AqiLevel, RankingItem } from "@/api/publicTypes";
import { AqiToast, isRiseToAlert } from "@/components/aqi/AqiToast";
import { hourLabel, peakHours } from "@/components/charts/ProfileChart";
import { formatDistance } from "@/components/stations/NearestStation";
import { mockApi, renderPage } from "@/test/render";
import { forecast, OVERVIEW, SCALE, series, station, STATIONS } from "@/test/fixtures";
import { HistoryPage } from "./HistoryPage";
import { OverviewPage } from "./OverviewPage";

// ECharts cần canvas thật: thay bằng bản tóm tắt
vi.mock("@/components/charts/SeriesChart", () => ({ SeriesChart: ({ title }: { title: string }) => <div data-testid="chart">{title}</div> }));
vi.mock("echarts/core", async (orig) => {
  const real = await orig<typeof import("echarts/core")>();
  return { ...real, init: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }) };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const rank = (over: Partial<RankingItem>): RankingItem => ({
  rank: 1, id: "ST001", name: "Trạm Bách Khoa", district: "Hai Bà Trưng", aqi: 52, level: "moderate", pm25: 12.3,
  hour_end: "2026-10-29T00:00:00+07:00", online: true, is_simulated: false, ...over,
}); // fmt: skip
const RANKING = {
  metric: "aqi",
  items: [rank({ rank: 1, id: "ST002", name: "Trạm Cầu Giấy", aqi: 160, level: "unhealthy", pm25: 70.1 }), rank({ rank: 2 }),
          rank({ rank: 3, id: "ST003", name: "Trạm Hồ Tây", aqi: null, level: null, pm25: null, hour_end: null, online: false })],
}; // fmt: skip

const base = (over: Record<string, unknown> = {}) => ({
  "/public/aqi-scale": SCALE,
  "/public/stations": STATIONS,
  "/public/overview": OVERVIEW,
  "/public/stations/ST001": station(),
  "/public/stations/ST001/forecast": forecast(),
  "/public/stations/ST001/weather": { status: 503, body: { error: { code: "WEATHER_UNAVAILABLE", message: "x" } } },
  "/public/stations/ST001/series": series([40, 45, 52]),
  "/public/ranking": RANKING,
  ...over,
});

describe("Trạm gần bạn", () => {
  it("cho phép định vị → gọi nearest với tọa độ rồi chuyển sang trạm gần nhất", async () => {
    const api = mockApi(base({
      "/public/stations/nearest": { items: [{ ...station({ id: "ST003", name: "Trạm Hồ Tây" }), distance_m: 1234 }] },
      "/public/stations/ST003": station({ id: "ST003", name: "Trạm Hồ Tây" }),
    }));
    vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 21.05, longitude: 105.82 } } as GeolocationPosition) } });
    renderPage(<OverviewPage />, "/?station=ST001");
    await userEvent.click(await screen.findByRole("button", { name: "Dùng vị trí của tôi" }));
    await waitFor(() => expect(screen.getByText(/Trạm gần bạn nhất: Trạm Hồ Tây \(ST003\), cách khoảng 1,2 km/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Trạm Hồ Tây"));
    const url = api.mock.calls.map(([u]) => String(u)).find((u) => u.includes("/nearest"));
    expect(url).toContain("lat=21.05");
    expect(url).toContain("lng=105.82");
    await waitFor(() => expect(api.mock.calls.some(([u]) => String(u).includes("/public/stations/ST003"))).toBe(true));
  });

  it("từ chối chia sẻ vị trí → giữ trạm đang xem, báo lý do, không gọi nearest", async () => {
    const api = mockApi(base());
    const denied = { code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "denied" };
    vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition: (_: PositionCallback, err: PositionErrorCallback) => err(denied as GeolocationPositionError) } });
    renderPage(<OverviewPage />, "/?station=ST001");
    await userEvent.click(await screen.findByRole("button", { name: "Dùng vị trí của tôi" }));
    expect(await screen.findByText(/chưa cho phép truy cập vị trí; đang hiển thị trạm mặc định/)).toBeInTheDocument();
    expect(api.mock.calls.some(([u]) => String(u).includes("/nearest"))).toBe(false);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Trạm Bách Khoa");
  });

  it("định dạng khoảng cách", () => {
    expect(formatDistance(350.4)).toBe("350 m");
    expect(formatDistance(1234)).toBe("1,2 km");
  });
});

describe("Xếp hạng trạm", () => {
  it("cao trước, mức ghi bằng chữ, trạm mất kết nối cuối; bấm dòng đổi trạm; đổi sang PM2.5", async () => {
    const api = mockApi(base());
    renderPage(<OverviewPage />, "/?station=ST001");
    const card = (await screen.findByRole("heading", { name: "Xếp hạng trạm" })).closest("section")!;
    const rows = await within(card).findAllByRole("button", { name: /Trạm/ });
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^1Trạm Cầu Giấy.*160Không lành mạnh/),
      expect.stringMatching(/^2Trạm Bách Khoa.*52Trung bình/),
      expect.stringMatching(/^3Trạm Hồ Tây.*Mất kết nối.*—/),
    ]);
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    await userEvent.click(within(card).getByRole("button", { name: "PM2.5" }));
    await waitFor(() => expect(api.mock.calls.some(([u]) => String(u).includes("ranking?metric=pm25"))).toBe(true));
    expect(within(card).getAllByRole("button", { name: /Trạm/ })).toHaveLength(3); // không nháy trống khi đổi
    await userEvent.click(within(card).getAllByRole("button", { name: /Trạm/ })[0]);
    await waitFor(() => expect(api.mock.calls.some(([u]) => String(u).includes("/public/stations/ST002"))).toBe(true));
  });
});

describe("Chu kỳ ngày", () => {
  const items = Array.from({ length: 24 }, (_, h) => ({ hour_of_day: h, aqi: h === 3 ? null : 40 + (h === 8 ? 80 : h), n_hours: h === 3 ? 0 : 30 }));

  it("giờ cao/thấp nhất bỏ giờ không có dữ liệu; nhãn giờ hai chữ số", () => {
    expect(peakHours(items)).toEqual({ max: items[8], min: items[0] });
    expect(peakHours(items.map((i) => ({ ...i, aqi: null })))).toBeNull();
    expect(hourLabel(7)).toBe("07:00");
  });

  it("trang Lịch sử có biểu đồ chu kỳ ngày, đổi 7 ngày gọi lại API, có bảng thay thế ghi mức bằng chữ", async () => {
    const api = mockApi(base({ "/public/stations/ST001/profile": { station_id: "ST001", days: 30, items } }));
    renderPage(<HistoryPage />, "/history?station=ST001");
    expect(await screen.findByRole("heading", { name: "Giờ nào trong ngày thường ô nhiễm nhất" })).toBeInTheDocument();
    expect(await screen.findByText(/Cao nhất lúc/)).toHaveTextContent("Cao nhất lúc 08:00 (AQI 120) · thấp nhất lúc 00:00 (AQI 40)");
    const table = screen.getByRole("table");
    expect(within(table).getByRole("row", { name: /08:00 120 Không tốt cho nhóm nhạy cảm 30/ })).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /03:00 — — 0/ })).toBeInTheDocument();
    const section = screen.getByRole("heading", { name: "Giờ nào trong ngày thường ô nhiễm nhất" }).closest("section")!;
    await userEvent.click(within(section).getByRole("button", { name: "Chu kỳ ngày tính trên 7 ngày" }));
    await waitFor(() => expect(api.mock.calls.some(([u]) => String(u).includes("profile?days=7"))).toBe(true));
  });
});

describe("Thông báo khi AQI tăng mức", () => {
  const level = (key: AqiLevel["level"]) => SCALE.items.find((l) => l.level === key)!;

  it("chỉ khi tăng lên từ usg trở lên", () => {
    expect(isRiseToAlert("moderate", "usg")).toBe(true);
    expect(isRiseToAlert("good", "moderate")).toBe(false);
    expect(isRiseToAlert("unhealthy", "usg")).toBe(false);
    expect(isRiseToAlert(null, "hazardous")).toBe(false);
  });

  it("hiện một lần khi tăng, mức nghiêm trọng dùng role alert; đổi trạm không tính là tăng; tự ẩn", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = render(<AqiToast station="ST001" stationName="Trạm A" level={level("moderate")} />);
    expect(screen.queryByRole("status")).toBeNull();
    view.rerender(<AqiToast station="ST001" stationName="Trạm A" level={level("usg")} />);
    expect(screen.getByRole("status")).toHaveTextContent("Trạm A: AQI giờ lên mức Không tốt cho nhóm nhạy cảm");
    view.rerender(<AqiToast station="ST001" stationName="Trạm A" level={level("very_unhealthy")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Rất không tốt");
    view.rerender(<AqiToast station="ST002" stationName="Trạm B" level={level("hazardous")} />);
    expect(screen.queryByRole("alert")).toBeNull();
    view.rerender(<AqiToast station="ST002" stationName="Trạm B" level={level("good")} />);
    view.rerender(<AqiToast station="ST002" stationName="Trạm B" level={level("unhealthy")} />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(15_000));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
