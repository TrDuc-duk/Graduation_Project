import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "@/test/render";
import { forecast, OVERVIEW, SCALE, series, station, STATIONS, weather } from "@/test/fixtures";
import { buildCharts, OverviewPage } from "./OverviewPage";

// ECharts cần canvas thật: thay bằng bản tóm tắt tên chuỗi để kiểm tra dữ liệu đưa vào biểu đồ
vi.mock("@/components/charts/SeriesChart", () => ({
  SeriesChart: ({ title, series: s }: { title: string; series: { name: string }[] }) => (
    <div data-testid="chart">{`${title}: ${s.map((x) => x.name).join(", ")}`}</div>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const base = (over: Record<string, unknown> = {}) => ({
  "/public/aqi-scale": SCALE,
  "/public/stations": STATIONS,
  "/public/overview": OVERVIEW,
  "/public/stations/ST001": station(),
  "/public/stations/ST001/forecast": forecast(),
  "/public/stations/ST001/weather": { status: 503, body: { error: { code: "WEATHER_UNAVAILABLE", message: "x" } } },
  "/public/stations/ST001/series": series([40, 45, 52]),
  ...over,
});

describe("OverviewPage", () => {
  it("đang tải: hiện khung chờ", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(screen.getByLabelText("Đang tải dữ liệu")).toBeInTheDocument();
  });

  it("AQI giờ là số chính, AQI tức thời là số phụ; màu theo thang backend; không còn dải cảnh báo; thời tiết 503 bị ẩn", async () => {
    mockApi(base());
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByTestId("aqi-hourly")).toHaveTextContent("52");
    expect(screen.getByTestId("aqi-instant")).toHaveTextContent("30");
    expect(screen.getByTestId("aqi-current")).toHaveTextContent("52");
    const card = screen.getByLabelText("Chỉ số chất lượng không khí");
    expect(card.style.getPropertyValue("--lvl")).toBe(SCALE.items[1].color);
    expect(screen.getByText("Trung bình", { selector: ".aqi-card__level .swap__value" })).toBeInTheDocument();
    expect(card.querySelector(".aqi-bar__mark")).not.toBeNull();
    expect(screen.queryByText("Cảnh báo Trung bình")).not.toBeInTheDocument();
    expect(screen.getByText("Khuyến nghị Trung bình")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Thông số thời tiết/ })).not.toBeInTheDocument();
    expect(document.querySelector(".wx-glass")).toBeNull();
    expect(screen.getAllByText("Cập nhật trực tiếp khi có số đo mới").length).toBeGreaterThan(0);
  });

  it("vẫn hiện ô chọn trạm khi chỉ có một trạm công khai", async () => {
    mockApi(base({ "/public/stations": { items: [station()] } }));
    renderPage(<OverviewPage />, "/");
    expect(await screen.findByTestId("aqi-hourly")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Trạm" })).toHaveValue("ST001");
  });

  it("giữ ô chọn trạm trong lúc tải chi tiết trạm", async () => {
    const fetchMock = mockApi(base());
    const respond = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input) =>
      String(input).endsWith("/public/stations/ST001") ? new Promise<Response>(() => {}) : respond(input),
    );
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByRole("combobox", { name: "Trạm" })).toHaveValue("ST001");
    expect(screen.getByLabelText("Đang tải dữ liệu")).toBeInTheDocument();
  });

  it("tải chi tiết lỗi: vẫn chọn được trạm khác và cập nhật đúng số liệu", async () => {
    const fetchMock = mockApi(base({
      "/public/stations/ST001": { status: 500, body: { error: { code: "INTERNAL", message: "Lỗi dữ liệu trạm" } } },
      "/public/stations/ST003": station({ id: "ST003", name: "Mô phỏng Hồ Tây", hourly: { ...station().hourly!, aqi: 80 } }),
      "/public/stations/ST003/forecast": forecast({ station_id: "ST003" }),
      "/public/stations/ST003/weather": { status: 503, body: {} },
      "/public/stations/ST003/series": { ...series([80]), station_id: "ST003" },
    }));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByText("Lỗi dữ liệu trạm")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Trạm" }), "ST003");
    expect(await screen.findByRole("heading", { name: /Chất lượng không khí tại Mô phỏng Hồ Tây/ })).toBeInTheDocument();
    expect(screen.getByTestId("aqi-hourly")).toHaveTextContent("80");
    expect(screen.getByRole("combobox", { name: "Trạm" })).toHaveValue("ST003");
    expect(screen.queryByText("Lỗi dữ liệu trạm")).not.toBeInTheDocument();
    for (const suffix of ["", "/forecast", "/weather", "/series"]) {
      expect(fetchMock.mock.calls.some(([url]) => new URL(url, "http://x").pathname.endsWith(`/stations/ST003${suffix}`))).toBe(true);
    }
  });

  it("thời tiết lấy được: khối kính mờ ở đầu trang và mục thông số thời tiết của trạm (không có độ ẩm)", async () => {
    mockApi(base({ "/public/stations/ST001/weather": weather() }));
    renderPage(<OverviewPage />, "/?station=ST001");
    const glass = await screen.findByRole("link", { name: /Mưa nhỏ/ });
    expect(glass).toHaveAttribute("href", "#weather-details");
    const details = await screen.findByRole("region", { name: /^Thông số thời tiết tại / });
    expect(details).toHaveTextContent("135° Đông Nam");
    expect(screen.getByTestId("weather-uv")).toHaveTextContent("6 Cao");
    expect(details).not.toHaveTextContent(/Độ ẩm/);
  });

  it("bố cục: khuyến nghị sức khỏe ở trên phần số đo; thang AQI ở cột phải, ngay dưới thẻ Trạm", async () => {
    mockApi(base());
    renderPage(<OverviewPage />, "/?station=ST001");
    const advice = await screen.findByRole("region", { name: "Khuyến nghị về sức khỏe" });
    const metrics = screen.getByRole("region", { name: "Các thông số đo" });
    expect(advice.compareDocumentPosition(metrics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const side = document.querySelector(".ov-side")!;
    const titles = [...side.querySelectorAll(":scope > section .card__title")].map((h) => h.textContent);
    expect(titles).toEqual(["Trạm", "Thang AQI Mỹ"]);
  });

  it('cảm biến không có số đo hiển thị "—", không phải 0', async () => {
    mockApi(base());
    renderPage(<OverviewPage />, "/?station=ST001");
    const tvoc = await screen.findByLabelText("TVOC: không có dữ liệu");
    expect(tvoc).toHaveTextContent("—");
  });

  it("trạm mất kết nối: nhãn nhỏ cạnh mã trạm (chi tiết khi rê chuột), không còn dải cảnh báo to; thẻ AQI ghi số liệu cũ", async () => {
    mockApi(base({ "/public/stations/ST001": station({ online: false }) }));
    renderPage(<OverviewPage />, "/?station=ST001");
    const chip = (await screen.findByText(/Trạm mất kết nối/)).closest(".status-chip")!;
    expect(chip).not.toBeNull();
    expect(chip.closest(".ov-hero__crumbs")).not.toBeNull();
    expect(chip.getAttribute("title")).toMatch(/^Cập nhật lần cuối .+ Các giá trị bên dưới là số đo cuối cùng\.$/);
    expect(document.querySelector(".banner")?.textContent ?? "").not.toMatch(/Trạm mất kết nối/);
    expect(screen.getByText("Số liệu cũ")).toBeInTheDocument();
  });

  it.each([
    [0, "good"], [59, "moderate"], [120, "usg"], [170, "unhealthy"], [250, "very_unhealthy"], [350, "hazardous"],
  ] as const)("chưa có AQI giờ: AQI tức thời %s đồng bộ số chính, màu, khuyến nghị và thang", async (value, key) => {
    const level = SCALE.items.find((l) => l.level === key)!;
    mockApi(base({ "/public/stations/ST001": station({ hourly: null, latest: { ...station().latest!, aqi_instant: value } }) }));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByTestId("aqi-current")).toHaveTextContent(String(value));
    expect(screen.getByTestId("aqi-hourly")).toHaveTextContent("—");
    const card = screen.getByLabelText("Chỉ số chất lượng không khí");
    expect(card).not.toHaveClass("aqi-card--empty");
    expect(card.style.getPropertyValue("--lvl")).toBe(level.color);
    expect(card.style.getPropertyValue("--lvl-text")).toBe(level.text_color);
    expect(within(card).getByText("AQI tức thời")).toBeInTheDocument();
    expect(within(card).getByText(level.label)).toBeInTheDocument();
    expect(screen.queryByText(level.alert.title)).not.toBeInTheDocument(); // dải cảnh báo theo mức đã bỏ
    expect(screen.getByText(level.advice, { exact: true })).toBeInTheDocument();
    expect(screen.getByText("Tham khảo theo AQI tức thời; chưa có AQI giờ.")).toBeInTheDocument();
    const scale = screen.getByRole("list", { name: "Thang AQI Mỹ" });
    expect(scale.querySelector('[aria-current="true"]')).toHaveTextContent(level.label);
  });

  it("không có cả AQI giờ lẫn tức thời: giữ thẻ trung tính và không tự đoán mức", async () => {
    mockApi(base({ "/public/stations/ST001": station({ hourly: null, latest: { ...station().latest!, aqi_instant: null } }) }));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByTestId("aqi-current")).toHaveTextContent("—");
    expect(screen.getByText("Chưa có AQI", { exact: true })).toBeInTheDocument();
    expect(screen.getByLabelText("Chỉ số chất lượng không khí")).toHaveClass("aqi-card--empty");
    expect(screen.queryByText(/Cảnh báo Trung bình/)).not.toBeInTheDocument();
    expect(screen.getByText("Chưa có chỉ số AQI để đưa ra khuyến nghị.")).toBeInTheDocument();
  });

  it("WHO: ngưỡng trung bình năm và 24 giờ chỉ là tham khảo, không tạo cảnh báo đỏ từ PM2.5 tức thời", async () => {
    mockApi(base({ "/public/stations/ST001": station({ latest: { ...station().latest!, pm25: 16 } }) }));
    renderPage(<OverviewPage />, "/?station=ST001");
    const link = await screen.findByRole("link", { name: "WHO 2021" });
    const band = link.closest(".who-band");
    expect(band).not.toHaveClass("who-band--over");
    expect(band).toHaveTextContent("trung bình năm 5 µg/m³, trung bình 24 giờ 15 µg/m³");
    expect(band).toHaveTextContent("không áp dụng trực tiếp cho một số đo tức thời");
    expect(screen.queryByText(/hiện tại gấp|hiện tại không vượt/)).not.toBeInTheDocument();
  });

  it("dự báo: 4 mốc nổi bật kèm độ tin cậy và sai số tham khảo; mở rộng đủ mốc", async () => {
    mockApi(base());
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByText("+3 giờ")).toBeInTheDocument();
    expect(screen.getAllByText("Sai số trung bình khoảng ±18")).toHaveLength(4);
    expect(screen.getAllByText("Độ tin cậy cao")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Xem đủ 5 mốc" }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Xu hướng, độ tin cậy thấp")).toBeInTheDocument();
  });

  it("dự báo cũ: nhãn 'Dự báo từ X giờ trước'; phát hành muộn có ghi chú", async () => {
    const stale = forecast({ status: "stale", freshness: { age_hours: 3, expected_input_hour: null } });
    stale.forecast!.issue_kind = "late";
    mockApi(base({ "/public/stations/ST001/forecast": stale }));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByText("Dự báo từ 3 giờ trước")).toBeInTheDocument();
    expect(screen.getByText("Dự báo phát hành muộn")).toBeInTheDocument();
  });

  it("chưa đủ dữ liệu dự báo: thông điệp backend và tiến độ 73 giờ", async () => {
    mockApi(base({
      "/public/stations/ST001/forecast": forecast({
        status: "insufficient_history", forecast: null, message: "Chưa đủ dữ liệu để dự báo.",
        latest_attempt: { input_hour: "x", status: "insufficient_history", readiness: { required_hours: 73, missing_hours: 23, eta_hours: 23 } },
      }),
    })); // fmt: skip
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByText(/Chưa đủ dữ liệu để dự báo/)).toBeInTheDocument();
    expect(screen.getByText(/Đã có 50\/73 giờ dữ liệu liên tục · còn khoảng 23 giờ/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Tiến độ đủ dữ liệu cho dự báo" })).toHaveAttribute("value", "50");
  });

  it("trạm mô phỏng: nhãn Mô phỏng, không bị coi là mất kết nối", async () => {
    const sim = station({ id: "ST003", name: "Mô phỏng Hồ Tây", is_simulated: true, online: false, latest: null });
    mockApi({ ...base(), "/public/stations/ST003": sim, "/public/stations/ST003/forecast": forecast(),
      "/public/stations/ST003/weather": { status: 503, body: {} }, "/public/stations/ST003/series": series([1]) }); // fmt: skip
    renderPage(<OverviewPage />, "/?station=ST003");
    expect(await screen.findByText("Trạm mô phỏng")).toBeInTheDocument();
    expect(screen.getByText("Mô phỏng", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.queryByText(/Trạm mất kết nối/)).not.toBeInTheDocument();
    expect(screen.queryByText("Số liệu cũ")).not.toBeInTheDocument();
  });

  it("chưa có trạm hoạt động", async () => {
    mockApi(base({ "/public/stations": { items: [] } }));
    renderPage(<OverviewPage />, "/");
    expect(await screen.findByText("Chưa có trạm hoạt động")).toBeInTheDocument();
  });

  it("trạm không tồn tại/không công khai: không tự nhảy sang trạm khác, cho chọn trạm", async () => {
    mockApi(base({ "/public/stations/ST009": { status: 404, body: { error: { code: "STATION_NOT_FOUND", message: "x" } } } }));
    renderPage(<OverviewPage />, "/?station=ST009");
    expect(await screen.findByText("Không tìm thấy trạm ST009")).toBeInTheDocument();
    expect(screen.queryByTestId("aqi-hourly")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("");
  });

  it("link cũ ?node=<id>: hướng dẫn chọn trạm, không đoán trạm", async () => {
    const fetchMock = mockApi(base());
    renderPage(<OverviewPage />, "/?node=1");
    expect(await screen.findByText("Liên kết cũ không còn dùng được")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/public/stations/ST"))).toBe(false);
  });

  it("không có ?station: dùng trạm mặc định của hệ thống", async () => {
    mockApi({ ...base({ "/public/overview": { ...OVERVIEW, default_station_id: "ST003" } }),
      "/public/stations/ST003": station({ id: "ST003", name: "Mô phỏng Hồ Tây" }), "/public/stations/ST003/forecast": forecast(),
      "/public/stations/ST003/weather": { status: 503, body: {} }, "/public/stations/ST003/series": series([1]) }); // fmt: skip
    renderPage(<OverviewPage />, "/");
    expect(await screen.findByRole("heading", { name: /Mô phỏng Hồ Tây/ })).toBeInTheDocument();
  });

  it("lỗi khác: thông điệp backend và nút thử lại", async () => {
    mockApi(base({ "/public/stations": { status: 500, body: { error: { code: "INTERNAL", message: "Lỗi máy chủ nội bộ" } } } }));
    renderPage(<OverviewPage />, "/?station=ST001");
    expect(await screen.findByText("Lỗi máy chủ nội bộ")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });
});

describe("buildCharts", () => {
  it("dự báo nối từ AQI giờ tại input_hour; mốc tin cậy thấp tách chuỗi xu hướng; chỉ tới +24 giờ", () => {
    const c = buildCharts(series([40, 45, 52]), forecast(), SCALE.items);
    const [hist, fc] = c.aqi;
    expect(hist.name).toBe("AQI giờ");
    expect(fc.dashed).toBe(true);
    expect(fc.points[0]).toEqual([Date.parse("2026-10-29T00:00:00+07:00"), 52]);
    expect(fc.points.map(([, v]) => v)).toEqual([52, 103, 106, 112, 124]);
    expect(c.aqi).toHaveLength(2); // mốc 27 giờ (thấp) nằm ngoài 24 giờ của biểu đồ
    expect(fc.noteOf?.(Date.parse(forecast().forecast!.items[0].target_time))).toBe("Sai số trung bình khoảng ±18");
  });

  it("giờ đầu vào thiếu dữ liệu: không nối dự báo qua khoảng trống", () => {
    const c = buildCharts(series([40, 45, null]), forecast(), SCALE.items);
    expect(c.aqi[1].points[0][1]).toBe(103);
  });

  it("không có dự báo: chỉ có lịch sử", () => {
    expect(buildCharts(series([1, 2]), forecast({ forecast: null }), SCALE.items).aqi).toHaveLength(1);
  });
});
