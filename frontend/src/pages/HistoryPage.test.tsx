import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCALE, series, STATIONS } from "@/test/fixtures";
import { mockApi, renderPage } from "@/test/render";
import { HistoryPage, stats } from "./HistoryPage";

vi.mock("@/components/charts/SeriesChart", () => ({
  SeriesChart: ({ title, series: s }: { title: string; series: { name: string }[] }) => (
    <div data-testid="chart">{`${title}: ${s.map((x) => x.name).join(", ")}`}</div>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const routes = (seriesBody: unknown = { ...series([40, null, 60]), resolution: "5min" }) => ({
  "/public/aqi-scale": SCALE,
  "/public/stations": STATIONS,
  "/public/stations/ST001/series": seriesBody,
});

describe("HistoryPage", () => {
  it("24 giờ mặc định 5 phút; nhãn AQI theo độ phân giải, không ghi chung 'AQI giờ'", async () => {
    const fetchMock = mockApi(routes());
    renderPage(<HistoryPage />, "/history?station=ST001");
    expect(await screen.findByText("AQI 5 phút trung bình")).toBeInTheDocument();
    expect(screen.getByText("AQI 5 phút: AQI 5 phút")).toBeInTheDocument();
    const url = new URL(String(fetchMock.mock.calls.find(([u]) => String(u).includes("/series"))![0]), "http://x");
    expect(url.searchParams.get("resolution")).toBe("5min");
    expect(url.searchParams.get("metrics")).toBe("aqi,pm25,pm10,temperature,humidity,co2,tvoc");
    expect(Date.parse(url.searchParams.get("to")!) - Date.parse(url.searchParams.get("from")!)).toBe(24 * 3600_000);
  });

  it("30 ngày chỉ cho theo giờ/theo ngày; số đo thô ghi 'AQI tức thời'", async () => {
    mockApi(routes({ ...series([50]), resolution: "raw" }));
    renderPage(<HistoryPage />, "/history?station=ST001&range=30d");
    const group = await screen.findByRole("group", { name: "Độ phân giải" });
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Theo giờ", "Theo ngày"]);
    expect(await screen.findByText("AQI tức thời trung bình")).toBeInTheDocument();
  });

  it("RANGE_TOO_LARGE: thông điệp backend kèm gợi ý chọn lại", async () => {
    mockApi(routes({ status: 422, body: { error: { code: "RANGE_TOO_LARGE", message: "Khoảng quá dài (tối đa 2 ngày).", details: { max_days: 2 } } } }));
    renderPage(<HistoryPage />, "/history?station=ST001&range=custom&res=raw");
    expect(await screen.findByText("Khoảng thời gian quá dài")).toBeInTheDocument();
    expect(screen.getByText(/Khoảng quá dài \(tối đa 2 ngày\)\. Hãy chọn khoảng ngắn hơn hoặc độ phân giải 5 phút hoặc theo giờ/)).toBeInTheDocument();
  });

  it("eCO₂/TVOC tắt mặc định, bật được; tắt hết thì nhắc chọn thông số", async () => {
    mockApi(routes());
    renderPage(<HistoryPage />, "/history?station=ST001");
    await screen.findByText("AQI 5 phút trung bình");
    expect(screen.queryByText(/Khí: eCO₂ và TVOC/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "eCO₂" }));
    expect(screen.getByText("Khí: eCO₂ và TVOC: eCO₂")).toBeInTheDocument();
    for (const name of ["AQI 5 phút", "PM2.5", "PM10", "Nhiệt độ", "Độ ẩm", "eCO₂"]) {
      await userEvent.click(screen.getByRole("button", { name }));
    }
    expect(screen.getByText("Chưa chọn thông số nào")).toBeInTheDocument();
  });

  it("trạm không còn công khai: cho chọn trạm khác", async () => {
    mockApi(routes({ status: 404, body: { error: { code: "STATION_NOT_FOUND", message: "x" } } }));
    renderPage(<HistoryPage />, "/history?station=ST001");
    expect(await screen.findByText("Không tìm thấy trạm ST001")).toBeInTheDocument();
  });
});

describe("stats", () => {
  it("bỏ null, không coi null là 0", () => {
    expect(stats([10, null, 30])).toEqual({ avg: 20, min: 10, max: 30, n: 2 });
    expect(stats([null, null])).toBeNull();
  });
});
