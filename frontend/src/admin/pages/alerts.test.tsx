import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlertRule } from "@/admin/api/types";
import { showAlertToast, useAlertToast } from "@/admin/hooks/alertToast";
import { calls, mockAdminApi, renderAdmin } from "@/admin/test/render";
import { AlertsPage, describeRule } from "./AlertsPage";

vi.mock("@/components/charts/SeriesChart", () => ({ SeriesChart: ({ title }: { title: string }) => <div data-testid="chart">{title}</div> }));

afterEach(() => vi.unstubAllGlobals());

const page = <T,>(items: T[]) => ({ items, page: 1, page_size: 50, total: items.length });

const alert = (over: Record<string, unknown> = {}) => ({
  id: 4, rule_id: 2, rule_name: "Bụi mịn tăng đột biến", kind: "threshold", severity: "critical", peak_severity: "critical",
  subject_type: "node", node_id: 1, station_code: "ST001", node_name: "Trạm Bách Khoa", gateway_id: null, gateway_name: null,
  metric: "pm25", peak_value: 300.5, last_value: 260, status: "open", message: "Bụi mịn tăng đột biến — ST001 · Trạm Bách Khoa: PM2.5 300,5 µg/m³",
  opened_at: "2026-10-29T10:00:00+07:00", last_triggered_at: "2026-10-29T10:05:00+07:00", trigger_count: 2,
  acknowledged_at: null, resolved_at: null, resolution: null, ...over,
}); // fmt: skip

const ALERTS = {
  ...page([alert(), alert({ id: 5, rule_name: "Pin yếu", kind: "battery_low", severity: "warning", metric: null, last_value: 15, peak_value: 15 }),
           alert({ id: 6, rule_name: "Gateway mất kết nối", kind: "gateway_offline", subject_type: "gateway", node_id: null, station_code: null, node_name: null, gateway_id: "GW_001", gateway_name: "Gateway C1", metric: null, last_value: null, peak_value: null })]),
  open_by_severity: { critical: 2, warning: 1 },
}; // fmt: skip

const DETAIL = {
  ...alert(), first_value: 300.5, note: null,
  events: [{ id: 10, event: "opened", severity: "critical", value: 300.5, occurred_at: "2026-10-29T10:00:00+07:00", recorded_at: "2026-10-29T10:00:01+07:00", details: null }],
  notifications: [{ id: 1, alert_event_id: 10, channel: "telegram", status: "sent", attempts: 1, last_error: null, sent_at: "2026-10-29T10:01:00+07:00", created_at: null }],
}; // fmt: skip

const RULES = {
  items: [
    { id: 1, name: "AQI giờ", kind: "threshold", metric: "aqi", basis: "hourly", operator: ">=", severity: null, node_id: null, enabled: true, updated_at: null,
      levels: [{ severity: "warning", threshold: 151, clear_threshold: 141 }, { severity: "critical", threshold: 201, clear_threshold: 191 }] },
    { id: 5, name: "Pin yếu", kind: "battery_low", metric: null, basis: null, operator: null, levels: [], severity: "warning", node_id: null, enabled: true, updated_at: null },
  ],
}; // fmt: skip

describe("Cảnh báo", () => {
  it("đang hoạt động: gộp theo đối tượng, giá trị theo loại; chi tiết có lịch sử và trạng thái Telegram; xác nhận kèm ghi chú", async () => {
    const api = mockAdminApi({ "/admin/alerts": ALERTS, "/admin/alerts/4": DETAIL, "/admin/nodes/1/readings": page([]), "POST /admin/alerts/4/acknowledge": alert({ status: "acknowledged" }) });
    renderAdmin(<AlertsPage />, { url: "/admin/alerts", role: "operator" });
    expect(await screen.findByText("2 nghiêm trọng · 1 cảnh báo")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ST001 · Trạm Bách Khoa" })).toHaveAttribute("href", "/admin/nodes/1");
    expect(screen.getByRole("link", { name: "GW_001 · Gateway C1" })).toHaveAttribute("href", "/admin/gateways/GW_001");
    expect(screen.getByText("· 2 cảnh báo")).toBeInTheDocument();
    expect(screen.getByText("260,0 µg/m³")).toBeInTheDocument();
    expect(screen.getByText("15 %")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Chi tiết cảnh báo 4" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findAllByText("Mở cảnh báo")).toHaveLength(2); // lịch sử + tin Telegram của sự kiện đó
    expect(within(sheet).getByText("Đã gửi")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Xác nhận" }));
    await userEvent.type(within(sheet).getByLabelText(/Ghi chú khi xác nhận/), "Đang kiểm tra tại chỗ");
    await userEvent.click(within(sheet).getByRole("button", { name: "Xác nhận" }));
    await waitFor(() => expect(calls(api)).toContainEqual(["POST /admin/alerts/4/acknowledge", { note: "Đang kiểm tra tại chỗ" }]));
    expect(await screen.findByText("Đã xác nhận cảnh báo.")).toBeInTheDocument();
  });

  it("không có cảnh báo: trạng thái rỗng rõ ràng", async () => {
    mockAdminApi({ "/admin/alerts": { ...page([]), open_by_severity: {} } });
    renderAdmin(<AlertsPage />, { url: "/admin/alerts" });
    expect(await screen.findByText("Không có cảnh báo nào đang mở")).toBeInTheDocument();
  });

  it("lịch sử: bộ lọc nằm trên URL và gửi đúng tham số", async () => {
    const api = mockAdminApi({ "/admin/alerts": ALERTS });
    renderAdmin(<AlertsPage />, { url: "/admin/alerts?tab=history" });
    await screen.findAllByRole("button", { name: /Chi tiết cảnh báo/ });
    await userEvent.selectOptions(screen.getByLabelText("Trạng thái"), "resolved");
    await waitFor(() => expect(api.mock.calls.some(([u]) => String(u).includes("status=resolved"))).toBe(true));
  });

  it("quy tắc: operator chỉ xem; admin bật/tắt được", async () => {
    mockAdminApi({ "/admin/alert-rules": RULES });
    const view = renderAdmin(<AlertsPage />, { url: "/admin/alerts?tab=rules", role: "operator" });
    expect(await screen.findByText("Chỉ quản trị viên được sửa quy tắc.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thêm quy tắc" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    view.unmount();

    const api = mockAdminApi({ "/admin/alert-rules": RULES, "PATCH /admin/alert-rules/5": { ...RULES.items[1], enabled: false } });
    renderAdmin(<AlertsPage />, { url: "/admin/alerts?tab=rules", role: "admin" });
    await userEvent.click(await screen.findByRole("switch", { name: "Bật quy tắc Pin yếu" }));
    await waitFor(() => expect(calls(api)).toContainEqual(["PATCH /admin/alert-rules/5", { enabled: false }]));
    expect(await screen.findByText('Đã tắt "Pin yếu".')).toBeInTheDocument();
  });

  it("mô tả quy tắc bằng chữ, đúng chiều của ngưỡng hết", () => {
    expect(describeRule(RULES.items[0] as AlertRule)).toBe(
      "Cảnh báo: AQI ≥ 151 (hết khi < 141); Nghiêm trọng: AQI ≥ 201 (hết khi < 191) · Trung bình giờ");
    expect(describeRule(RULES.items[1] as AlertRule)).toMatch(/^Pin < 20 % \(hết khi ≥ 30 %\)/);
  });

  it("thông báo nổi khi có cảnh báo mới", () => {
    showAlertToast({ alert_id: 7, severity: "critical", message: "m" });
    expect(useAlertToast.getState().toast?.alert_id).toBe(7);
    showAlertToast(null);
    expect(useAlertToast.getState().toast?.alert_id).toBe(7); // dữ liệu hỏng không xóa thông báo đang hiện
    useAlertToast.getState().dismiss();
    expect(useAlertToast.getState().toast).toBeNull();
  });
});
