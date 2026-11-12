import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "@/test/render";
import { SCALE, STATIONS } from "@/test/fixtures";
import { DataApiPage, toRange, vnDate } from "./DataApiPage";

afterEach(() => vi.unstubAllGlobals());

const HOURLY = {
  station_id: "ST001", name: "Trạm Bách Khoa", is_simulated: false, from: "x", to: "y",
  units: { pm25: "µg/m³" },
  items: [
    { hour_end: "2026-11-12T23:00:00+07:00", aqi: 50, level: "good", pm25: 12.09, pm10: 54.9, humidity: 70, temperature: 30.1 },
    { hour_end: "2026-11-13T00:00:00+07:00", aqi: 160, level: "unhealthy", pm25: 70.12, pm10: 90.0, humidity: 71, temperature: 29.8 },
  ],
}; // fmt: skip

describe("Khoảng ngày", () => {
  it("ngày theo giờ Việt Nam, tính cả ngày cuối", () => {
    expect(vnDate(0, Date.parse("2026-11-12T18:30:00Z"))).toBe("2026-11-13"); // 01:30 sáng 13/11 giờ VN
    expect(toRange("2026-11-07", "2026-11-13")).toEqual({ from: "2026-11-07T00:00:00+07:00", to: "2026-11-14T00:00:00+07:00", days: 7 });
    expect(toRange("2026-11-13", "2026-11-12")).toBeNull();
    expect(toRange("2026-10-01", "2026-11-13")?.days).toBe(44);
  });
});

describe("Trang API dữ liệu", () => {
  it("link tải CSV/JSON và đường dẫn API đúng trạm, khoảng ngày; bảng xem trước giờ mới nhất trước, mức bằng chữ", async () => {
    const api = mockApi({ "/public/stations": STATIONS, "/public/aqi-scale": SCALE, "/public/stations/ST001/hourly": HOURLY });
    renderPage(<DataApiPage />, "/data?station=ST001");
    const csv = await screen.findByRole("link", { name: "Tải CSV" });
    const href = csv.getAttribute("href")!;
    expect(href).toMatch(/^\/api\/v1\/public\/stations\/ST001\/hourly\?from=.*&to=.*&format=csv$/);
    expect(csv).toHaveAttribute("download");
    expect(screen.getByRole("link", { name: "Tải JSON" }).getAttribute("href")).toContain("format=json");
    expect(screen.getByText(new RegExp(`^curl -o ST001\\.csv "http://localhost(:\\d+)?${href.replace(/[?.]/g, "\\$&")}"$`))).toBeInTheDocument();
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent(/160.*Không lành mạnh.*70,12.*90,0/);
    expect(screen.getByText(/2 giờ có dữ liệu/)).toBeInTheDocument();
    const url = api.mock.calls.map(([u]) => String(u)).find((u) => u.includes("/hourly"))!;
    expect(new URL(url, "http://x").searchParams.get("format")).toBe("json");
  });

  it("khoảng quá 31 ngày: báo lỗi, không có link tải, không gọi API", async () => {
    const api = mockApi({ "/public/stations": STATIONS, "/public/aqi-scale": SCALE, "/public/stations/ST001/hourly": HOURLY });
    renderPage(<DataApiPage />, "/data?station=ST001");
    await screen.findByRole("link", { name: "Tải CSV" });
    fireEvent.change(screen.getByLabelText("Từ"), { target: { value: "2026-01-01" } });
    expect(await screen.findByText(/tối đa 31 ngày/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Tải CSV" })).toBeNull();
    expect(screen.queryByText("Đường dẫn API")).toBeNull();
    expect(api.mock.calls.filter(([u]) => String(u).includes("2026-01-01"))).toHaveLength(0);
  });

  it("sao chép đường dẫn bằng clipboard", async () => {
    mockApi({ "/public/stations": STATIONS, "/public/aqi-scale": SCALE, "/public/stations/ST001/hourly": HOURLY });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderPage(<DataApiPage />, "/data?station=ST001");
    await userEvent.click(await screen.findByRole("button", { name: "Sao chép JSON" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/hourly\?.*format=json$/)));
    expect(await screen.findByText("Đã chép")).toBeInTheDocument();
  });

  it("chưa có trạm công khai", async () => {
    mockApi({ "/public/stations": { items: [] }, "/public/aqi-scale": SCALE });
    renderPage(<DataApiPage />, "/data");
    expect(await screen.findByText("Chưa có trạm hoạt động")).toBeInTheDocument();
  });
});
