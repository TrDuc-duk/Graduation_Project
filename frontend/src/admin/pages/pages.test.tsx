import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodeBody, nodeFormErrors, nodeFormFrom } from "@/admin/components/NodeForm";
import { calls, mockAdminApi, renderAdmin } from "@/admin/test/render";
import { OVERVIEW as PUBLIC_OVERVIEW, SCALE, station } from "@/test/fixtures";
import { ForecastPage } from "./ForecastPage";
import { NodeDetailPage } from "./NodeDetailPage";
import { OverviewPage } from "./OverviewPage";
import { PendingPage } from "./PendingPage";
import { SystemPage } from "./SystemPage";
import { TelemetryLogsPage } from "./TelemetryLogsPage";

vi.mock("@/components/charts/SeriesChart", () => ({ SeriesChart: ({ title }: { title: string }) => <div data-testid="chart">{title}</div> }));

afterEach(() => vi.unstubAllGlobals());

const page = <T,>(items: T[]) => ({ items, page: 1, page_size: 50, total: items.length });

const OVERVIEW = {
  devices: { nodes: { active: 3, pending: 1 }, node_connectivity: { online: 2 }, gateways: { active: 1 }, gateway_connectivity: { online: 1 }, public: 2, sensor_error_nodes: 0, battery_low_nodes: 1 },
  ingest_24h: { batches: 10, accepted: 30, duplicates: 1, rejected: 2, error_batches: 1, stale_batches: 0 },
  data_24h: { hours: 48, coverage_avg: 0.9, recompute_queue: 0 },
  forecast: { nodes: 2, latest_input_hour: "2026-10-29T23:00:00+07:00", latest_status: { ok: 2 }, not_forecastable: [], mae_7d: 12.3, persistence_mae_7d: 15.1, pairs_7d: 40 },
  system: { model_loaded: true, outbox_failed: 0, outbox_lag_s: null, pipeline_pending_hours: 0, security_warning_24h: 0, security_critical_24h: 0 },
  alerts: { open: 2, by_severity: { critical: 1, warning: 1 } },
  todo: [{ kind: "critical_alerts", count: 1, target: "/admin/alerts" }, { kind: "pending_devices", count: 1, target: "/admin/devices/pending" }, { kind: "battery_low", count: 1, target: "/admin/nodes" }],
};

const OVERVIEW_ROUTES = (over: Record<string, unknown> = {}) => ({
  "/admin/overview": OVERVIEW,
  "/public/overview": PUBLIC_OVERVIEW,
  "/public/aqi-scale": SCALE,
  "/public/stations": { items: [station({ id: "ST001", name: "Trạm Bách Khoa" }), station({ id: "ST003", name: "Mô phỏng Hồ Tây", hourly: { ...station().hourly!, aqi: 160, level: "unhealthy" } }), station({ id: "ST004", name: "Trạm mới", hourly: null })] },
  "/admin/nodes": page([{ id: 1, station_code: "ST001", name: "Trạm Bách Khoa", connectivity: "online", battery_pct: 15, last_seen_at: null }]),
  "/admin/alerts": { ...page([{ id: 4, rule_name: "Bụi mịn tăng đột biến", kind: "threshold", severity: "critical", subject_type: "node", node_id: 1, station_code: "ST001", node_name: "Trạm Bách Khoa", gateway_id: null, opened_at: "2026-10-29T10:00:00+07:00", status: "open" }]), open_by_severity: { critical: 1 } },
  "/admin/audit-logs": page([{ id: 9, occurred_at: "2026-10-29T10:00:00+07:00", user_id: 1, username: "admin", action: "node.approve", entity_type: "node", entity_id: "7", changes: null, ip: null }]),
  ...over,
});

describe("Tổng quan", () => {
  it("việc cần làm dẫn thẳng tới trang xử lý; cảnh báo nghiêm trọng dẫn tới trang Cảnh báo", async () => {
    mockAdminApi(OVERVIEW_ROUTES());
    renderAdmin(<OverviewPage />);
    expect(await screen.findByRole("link", { name: /1 thiết bị chờ duyệt/ })).toHaveAttribute("href", "/admin/devices/pending");
    expect(screen.getByRole("link", { name: /pin yếu/ })).toHaveAttribute("href", "/admin/nodes");
    expect(screen.getByText("12,3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /1 cảnh báo nghiêm trọng đang mở/ })).toHaveAttribute("href", "/admin/alerts");
    expect(screen.getByText("1 nghiêm trọng · 1 mức khác")).toBeInTheDocument();
    const recent = await screen.findByRole("list", { name: "Cảnh báo đang mở" });
    expect(within(recent).getByRole("link", { name: /Bụi mịn tăng đột biến/ })).toHaveAttribute("href", "/admin/alerts?alert=4");
  });

  it("chỉ số chính, AQI theo trạm (ô nhiễm nhất trước, nhãn theo thang), tình trạng thiết bị và hoạt động gần đây", async () => {
    mockAdminApi(OVERVIEW_ROUTES());
    renderAdmin(<OverviewPage />);
    expect(await screen.findByText("2 / 3")).toBeInTheDocument(); // node trực tuyến / đang hoạt động
    expect(await screen.findByText("Trung bình", { selector: "span" })).toBeInTheDocument(); // AQI trung bình 52
    const rows = within(await screen.findByRole("list", { name: "AQI giờ theo trạm" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows[0]).toMatch(/ST003.*160Không lành mạnh/);
    expect(rows[2]).toMatch(/ST004.*Chưa có AQI giờ/);
    expect(await screen.findByText("15 %")).toBeInTheDocument(); // pin của thiết bị
    expect(await screen.findByText(/duyệt node 7/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Xem tất cả: Hoạt động gần đây" })).toHaveAttribute("href", "/admin/logs");
  });

  it("lỗi tải: thông điệp backend và nút thử lại", async () => {
    mockAdminApi(OVERVIEW_ROUTES({ "/admin/overview": { status: 500, body: { error: { code: "X", message: "Máy chủ lỗi" } } } }));
    renderAdmin(<OverviewPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ lỗi");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });
});

const PENDING = {
  gateways: [{ id: "GW_013", name: "GW_013", location_desc: null, registered_via: "auto_discovered", created_at: null, first_data_at: "2026-10-29T10:00:00+07:00", last_seen_at: null, last_ip: "10.0.0.9", sends_msg_id: true, records: 4, sample_payload: { gateway_id: "GW_013", data: [] } }],
  nodes: [{ id: 7, station_code: "ST007", device_code: "NODE_076", name: "NODE_076", registered_via: "auto_discovered", home_gateway_id: "GW_013", last_gateway_id: null, first_data_at: null, last_heard_at: null, records: 4, last_measured_at: null }],
};

describe("Chờ duyệt", () => {
  it("duyệt Gateway gọi approve; từ chối cần xác nhận rồi mới PATCH disabled", async () => {
    const api = mockAdminApi({ "/admin/devices/pending": PENDING, "POST /admin/gateways/GW_013/approve": { id: "GW_013" }, "PATCH /admin/gateways/GW_013": { id: "GW_013" } });
    renderAdmin(<PendingPage />);
    expect(await screen.findByText(/4 bản ghi đang cách ly/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Duyệt" })[0]);
    await userEvent.click(await screen.findByRole("button", { name: "Duyệt Gateway" }));
    await waitFor(() => expect(calls(api)).toContainEqual(["POST /admin/gateways/GW_013/approve", { name: "GW_013", location_desc: null }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); // hộp thoại đóng xong mới thao tác tiếp
    await userEvent.click(screen.getByRole("button", { name: "Từ chối" }));
    expect(calls(api).some(([k]) => k === "PATCH /admin/gateways/GW_013")).toBe(false); // chưa xác nhận
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Từ chối" }));
    await waitFor(() => expect(calls(api)).toContainEqual(["PATCH /admin/gateways/GW_013", { status: "disabled" }]));
    expect(await screen.findByRole("status")).toHaveTextContent("Đã tạm dừng Gateway GW_013.");
  });

  it("duyệt node: kiểm tra tên và cặp tọa độ cạnh trường, gửi đúng body", async () => {
    const api = mockAdminApi({ "/admin/devices/pending": PENDING, "POST /admin/nodes/7/approve": { id: 7 } });
    renderAdmin(<PendingPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Duyệt ST007 · NODE_076" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Tên trạm");
    await userEvent.clear(name);
    await userEvent.type(within(dialog).getByLabelText("Vĩ độ"), "21.01");
    await userEvent.click(within(dialog).getByRole("button", { name: "Duyệt node" }));
    expect(within(dialog).getByText("Nhập tên trạm.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Nhập đủ cả vĩ độ và kinh độ/)).toBeInTheDocument();
    await userEvent.type(name, "Trạm Hồ Gươm");
    await userEvent.type(within(dialog).getByLabelText("Kinh độ"), "105.85");
    await userEvent.click(within(dialog).getByRole("button", { name: "Duyệt node" }));
    await waitFor(() => expect(calls(api).find(([k]) => k === "POST /admin/nodes/7/approve")?.[1]).toMatchObject({ name: "Trạm Hồ Gươm", latitude: 21.01, longitude: 105.85, is_public: true }));
  });
});

describe("NodeForm", () => {
  it("không gửi tọa độ nửa vời, chu kỳ ngoài 5–86 400 giây là lỗi", () => {
    const v = nodeFormFrom({ name: "A" });
    expect(nodeBody(v)).not.toHaveProperty("latitude");
    expect(nodeFormErrors({ ...v, expected_interval_s: "2" }).interval).toBeDefined();
    expect(nodeFormErrors({ ...v, position: { lat: 21, lng: null } }).position).toBeDefined();
    expect(nodeFormErrors({ ...v, position: { lat: 91, lng: 1 } }).position).toBe("Tọa độ không hợp lệ.");
    expect(nodeBody({ ...v, expected_interval_s: "300", district: "  " })).toMatchObject({ expected_interval_s: 300, district: null });
  });
});

const NODE = {
  id: 1, station_code: "ST001", device_code: "NODE_001", lora_network_id: 1, lora_addr: 1, name: "Bách Khoa", district: null, address: null,
  latitude: 21, longitude: 105.8, environment: "outdoor", status: "active", registered_via: "admin", is_public: true, forecast_enabled: true,
  is_simulated: false, power_source: "battery", expected_interval_s: 300, interval_locked: false, observed_interval_s: 300, effective_interval_s: 300,
  offline_after_s: null, connectivity: "online", last_seen_at: null, last_heard_at: null, last_measurement_at: null, battery_pct: 80,
  lost_packets_24h: 0, last_gateway_id: "GW_001", home_gateway_id: null, approved_at: null, first_data_at: null, retired_at: null,
  sensors: [{ sensor: "ccs811", enabled: true, health: "ok", last_ok_at: null, last_error_at: null, error_streak: 0, note: null }], gateways: [],
};
const nodeRoutes = (over: object = {}) => ({
  "/admin/nodes/1": { ...NODE, ...over },
  "/admin/nodes/1/battery": { time: [], battery: [], resolution: "hour" },
  "/admin/nodes/1/coverage": { radius_m: 800, has_position: true, gateways: [] },
  "/admin/nodes/1/readings": page([]),
  "/admin/forecast/runs": page([]),
  "PATCH /admin/nodes/1/sensors/ccs811": {},
});

describe("Chi tiết node", () => {
  it("admin thấy nút Xóa khi node chưa từng có dữ liệu; operator không thấy", async () => {
    mockAdminApi(nodeRoutes());
    const { unmount } = renderAdmin(<NodeDetailPage />, { url: "/admin/nodes/1", path: "/admin/nodes/:id" });
    expect(await screen.findByRole("button", { name: "Xóa" })).toBeInTheDocument();
    unmount();
    mockAdminApi(nodeRoutes());
    renderAdmin(<NodeDetailPage />, { url: "/admin/nodes/1", path: "/admin/nodes/:id", role: "operator" });
    expect(await screen.findByRole("button", { name: "Ngưng hoạt động" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Xóa" })).not.toBeInTheDocument();
  });

  it("node đã có dữ liệu thì không có Xóa; tắt cảm biến gửi PATCH", async () => {
    const api = mockAdminApi(nodeRoutes({ first_data_at: "2026-10-01T00:00:00+07:00" }));
    renderAdmin(<NodeDetailPage />, { url: "/admin/nodes/1", path: "/admin/nodes/:id" });
    await userEvent.click(await screen.findByRole("switch", { name: /Bật CCS811/ }));
    await waitFor(() => expect(calls(api)).toContainEqual(["PATCH /admin/nodes/1/sensors/ccs811", { enabled: false }]));
    expect(screen.queryByRole("button", { name: "Xóa" })).not.toBeInTheDocument();
  });
});

const MODEL = { id: 1, dir_name: "v1-no_fill", model_version: "v1", algorithm: "xgboost", nan_policy: "no_fill", horizons: [3, 72], required_history_hours: 73, feature_count: 184,
  bundle_sha256: "abcdef1234567890", dataset_sha256: null, library_versions: null, metrics: {}, status: "available", status_reason: null, is_active: false, activated_at: null, last_loaded_at: null };
const forecastRoutes = {
  "/admin/models": { items: [MODEL], loaded_sha256: null },
  "/admin/forecast/runs": { items: [] },
  "/admin/forecast/accuracy": { items: [], from_day: "2026-10-22", to_day: "2026-10-29" },
};

describe("AI / Dự báo", () => {
  it("operator không thấy Quét model / Kích hoạt; admin thấy", async () => {
    mockAdminApi(forecastRoutes);
    const { unmount } = renderAdmin(<ForecastPage />, { role: "operator" });
    expect(await screen.findByText("v1-no_fill")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quét model" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kích hoạt" })).not.toBeInTheDocument();
    unmount();
    mockAdminApi(forecastRoutes);
    renderAdmin(<ForecastPage />, { role: "admin" });
    expect(await screen.findByRole("button", { name: "Quét model" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Kích hoạt" })).toBeInTheDocument();
  });

  it("file CSV quá 5 MB bị chặn ở trình duyệt, không gửi lên; lỗi backend hiện cạnh form", async () => {
    const api = mockAdminApi({ ...forecastRoutes, "POST /admin/forecast/predict-csv": { status: 422, body: { error: { code: "INVALID_CSV", message: "CSV không hợp lệ: Cột không khớp" } } } });
    renderAdmin(<ForecastPage />);
    const input = await screen.findByLabelText("File CSV");
    await userEvent.upload(input, new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.csv", { type: "text/csv" }));
    await userEvent.click(screen.getByRole("button", { name: "Dự báo" }));
    expect(screen.getByRole("alert")).toHaveTextContent("File quá lớn (tối đa 5 MB).");
    expect(calls(api).some(([k]) => k.startsWith("POST /admin/forecast/predict-csv"))).toBe(false);
    await userEvent.upload(input, new File(["time,AQI\n"], "bad.csv", { type: "text/csv" }));
    await userEvent.click(screen.getByRole("button", { name: "Dự báo" }));
    expect(await screen.findByText("CSV không hợp lệ: Cột không khớp")).toBeInTheDocument();
  });
});

describe("Nhật ký telemetry", () => {
  it("payload gốc hiển thị dạng text trong <pre>, không dựng HTML", async () => {
    const batch = { id: 5, received_at: "2026-10-29T10:00:00+07:00", kind: "telemetry", gateway_id: "GW_001", remote_ip: "10.0.0.1", http_status: 200, item_count: 1,
      accepted: 1, duplicates: 0, superseded: 0, heartbeats: 0, rejected: 0, has_msg_id: true, stale_suspected: false, stale_reason: null, possible_age_s: null,
      error: null, processing_ms: 4, attempts: 1 };
    mockAdminApi({ "/admin/ingest/batches": page([batch]), "/admin/ingest/batches/5": { ...batch, payload: { name: "<img src=x onerror=alert(1)>" }, measurements: [] } });
    const { container } = renderAdmin(<TelemetryLogsPage />, { url: "/admin/telemetry-logs?batch=5" });
    const pre = await screen.findByText(/onerror=alert/);
    expect(pre.tagName).toBe("PRE");
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("Hệ thống", () => {
  const health = { version: "0.1.0", process_id: "p", app_role: "all", uptime_s: 100,
    db: { status: "ok", server_version: "16", size_bytes: 1024, extensions: { timescaledb: "2", postgis: "3" } },
    model: { loaded_sha256: "a", loaded_dir: "v1", active_sha256: "a", in_sync: true },
    scheduler: { active_here: true, running: true, jobs: [] }, outbox: { pending: 0, failed: 1, lag_s: null },
    disk: { total_bytes: 100, used_bytes: 50, used_pct: 50, level: "ok", warn_pct: 70, critical_pct: 85 }, tables: [] };
  const routes = {
    "/admin/system/health": health, "/admin/system/jobs": page([]), "/admin/system/security-events": page([]),
    "/admin/system/pipeline": { latest_hour: null, steps: [], pending: [] },
    "/admin/system/outbox": page([{ id: 9, created_at: "2026-10-29T10:00:00+07:00", kind: "gateway_approved", partition_key: null, payload: {}, available_at: "", attempts: 10, status: "failed", processed_at: null, last_error: "boom" }]),
    "POST /admin/system/outbox/9/retry": { ok: true },
  };

  it("chạy lại outbox: chỉ admin, hỏi xác nhận, có phản hồi", async () => {
    const api = mockAdminApi(routes);
    renderAdmin(<SystemPage />);
    await userEvent.click(await screen.findByRole("tab", { name: "Outbox" }));
    await userEvent.click(await screen.findByRole("button", { name: "Chạy lại" }));
    await userEvent.click(await screen.findByRole("button", { name: "Chạy lại" }));
    await waitFor(() => expect(calls(api).map(([k]) => k)).toContain("POST /admin/system/outbox/9/retry"));
    expect(await screen.findByText(/Đã đưa sự kiện #9 về hàng chờ/)).toBeInTheDocument();
  });

  it("operator không có nút chạy lại", async () => {
    mockAdminApi(routes);
    renderAdmin(<SystemPage />, { role: "operator" });
    await userEvent.click(await screen.findByRole("tab", { name: "Outbox" }));
    expect(await screen.findByText("boom")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Chạy lại" })).not.toBeInTheDocument();
  });
});

describe("LocationPicker", () => {
  it("gõ số thập phân không mất dấu chấm; chữ không hợp lệ giữ nguyên để form báo lỗi", async () => {
    const { LocationPicker } = await import("@/admin/components/LocationPicker");
    const { useState } = await import("react");
    const { render } = await import("@testing-library/react");
    const seen: unknown[] = [];
    function Host() {
      const [v, setV] = useState<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
      return <LocationPicker value={v} onChange={(x) => { seen.push(x); setV(x); }} />;
    }
    render(<Host />);
    await userEvent.type(screen.getByLabelText("Vĩ độ"), "21.0285");
    expect(screen.getByLabelText("Vĩ độ")).toHaveValue("21.0285");
    expect(seen.at(-1)).toEqual({ lat: 21.0285, lng: null });
    await userEvent.type(screen.getByLabelText("Kinh độ"), "abc");
    expect(screen.getByLabelText("Kinh độ")).toHaveValue("abc");
    expect(Number.isNaN((seen.at(-1) as { lng: number }).lng)).toBe(true);
  });
});
