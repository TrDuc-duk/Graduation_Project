import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompletenessRow } from "@/admin/api/types";
import { NAV_ITEMS } from "@/admin/components/layout/nav";
import { hasRole } from "@/admin/auth/store";
import { calls, mockAdminApi, renderAdmin } from "@/admin/test/render";
import { ConfigPage } from "./ConfigPage";
import { cellText, coverageBin, DataPage } from "./DataPage";
import { UsersPage } from "./UsersPage";

afterEach(() => vi.unstubAllGlobals());

const user = (over: Record<string, unknown> = {}) => ({
  id: 2, username: "op1", full_name: "Vận hành 1", role: "operator", is_active: true, last_login_at: null, locked_until: null,
  password_changed_at: "2026-11-01T08:00:00+07:00", active_sessions: 1, ...over,
}); // fmt: skip
const USERS = { items: [user({ id: 1, username: "tester", full_name: null, role: "admin" }), user(), user({ id: 3, username: "op2", is_active: false, active_sessions: 0 })] };

describe("Người dùng", () => {
  it("bảng: vai trò, trạng thái bằng chữ; không có nút xóa chính mình; thêm người dùng kiểm tra tên và mật khẩu", async () => {
    const api = mockAdminApi({ "GET /admin/users": USERS, "POST /admin/users": user({ id: 4, username: "new.user" }) });
    renderAdmin(<UsersPage />, { url: "/admin/users" });
    expect(await screen.findByText("op1")).toBeInTheDocument();
    expect(screen.getByText("Bạn")).toBeInTheDocument();
    expect(screen.getByText("Đã khóa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Xóa tester" })).toBeNull();
    expect(screen.getByRole("button", { name: "Xóa op1" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Thêm người dùng" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Thêm người dùng" });
    await userEvent.type(within(dialog).getByLabelText("Tên đăng nhập"), "New.User");
    await userEvent.type(within(dialog).getByLabelText("Mật khẩu"), "short");
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Mật khẩu"), "-password");
    await userEvent.click(submit);
    await waitFor(() => expect(calls(api).some(([k]) => k === "POST /admin/users")).toBe(true));
    expect(calls(api).find(([k]) => k === "POST /admin/users")?.[1]).toEqual({ username: "new.user", password: "short-password", role: "operator", full_name: null });
    expect(await screen.findByText("Đã thêm tài khoản new.user.")).toBeInTheDocument();
  });

  it("sửa chính mình chỉ đổi họ tên; khóa người khác gửi is_active=false; lỗi backend hiện trong hộp thoại", async () => {
    const api = mockAdminApi({
      "GET /admin/users": USERS,
      "PATCH /admin/users/1": user({ id: 1 }),
      "PATCH /admin/users/2": { status: 409, body: { error: { code: "LAST_ADMIN", message: "Phải còn ít nhất một quản trị viên hoạt động" } } },
    });
    renderAdmin(<UsersPage />, { url: "/admin/users" });
    await userEvent.click(await screen.findByRole("button", { name: "Sửa tester" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Vai trò")).toBeNull();
    expect(within(dialog).queryByLabelText("Cho phép đăng nhập")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(calls(api).find(([k]) => k === "PATCH /admin/users/1")?.[1]).toEqual({ full_name: null }));

    await userEvent.click(await screen.findByRole("button", { name: "Sửa op1" }));
    dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByLabelText("Cho phép đăng nhập"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(await within(dialog).findByText("Phải còn ít nhất một quản trị viên hoạt động")).toBeInTheDocument();
    expect(calls(api).find(([k]) => k === "PATCH /admin/users/2")?.[1]).toEqual({ full_name: "Vận hành 1", role: "operator", is_active: false });
  });

  it("phiên đăng nhập của người dùng: thu hồi từng phiên; đặt lại mật khẩu ≥ 10 ký tự", async () => {
    const api = mockAdminApi({
      "GET /admin/users": USERS,
      "GET /admin/users/2/sessions": [{ sid: "s-1", created_at: "2026-11-01T08:00:00+07:00", last_seen_at: "2026-11-01T09:00:00+07:00", expires_at: "2026-11-08T08:00:00+07:00", user_agent: "Firefox", ip: "10.0.0.5", current: false }],
      "DELETE /admin/users/2/sessions/s-1": { ok: true },
      "POST /admin/users/2/reset-password": { ok: true },
    });
    renderAdmin(<UsersPage />, { url: "/admin/users" });
    await userEvent.click(await screen.findByRole("button", { name: "Phiên đăng nhập của op1" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Firefox")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Thu hồi" }));
    await waitFor(() => expect(calls(api).some(([k]) => k === "DELETE /admin/users/2/sessions/s-1")).toBe(true));
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Đặt lại mật khẩu op1" }));
    const pw = await screen.findByRole("dialog");
    await userEvent.type(within(pw).getByLabelText("Mật khẩu mới"), "new-password-1");
    await userEvent.click(within(pw).getByRole("button", { name: "Đặt lại mật khẩu" }));
    expect(await screen.findByText(/Đã đặt lại mật khẩu cho op1/)).toBeInTheDocument();
    expect(calls(api).find(([k]) => k === "POST /admin/users/2/reset-password")?.[1]).toEqual({ new_password: "new-password-1" });
  });

  it("điều hướng: Người dùng, Cấu hình chỉ hiện với admin; Dữ liệu hiện với cả operator", () => {
    const visible = (role: "admin" | "operator") => NAV_ITEMS.filter((i) => hasRole({ id: 1, username: "x", full_name: null, role }, i.roles)).map((i) => i.to);
    expect(visible("admin")).toEqual(expect.arrayContaining(["/admin/users", "/admin/config", "/admin/data"]));
    expect(visible("operator")).not.toContain("/admin/users");
    expect(visible("operator")).not.toContain("/admin/config");
    expect(visible("operator")).toContain("/admin/data");
  });
});

const setting = (over: { key: string } & Record<string, unknown>) => ({
  value: 0, default: 0, group: "devices", editable: true, kind: "int", min: 0, max: 100, choices: [], updated_at: null, updated_by: null, ...over,
}); // fmt: skip
const SETTINGS = {
  items: [
    setting({ key: "default_station_id", group: "public", kind: "station", value: null, default: null, min: null, max: null }),
    setting({ key: "gateway_offline_after_s", value: 900, default: 900, min: 300, max: 86400 }),
    setting({ key: "telegram_enabled", group: "telegram", kind: "bool", value: true, default: true, min: null, max: null }),
    setting({ key: "telegram_min_severity", group: "telegram", kind: "choice", value: "warning", default: "warning", choices: ["info", "warning", "critical"], min: null, max: null }),
    setting({ key: "public_horizons", group: "forecast", kind: "readonly", editable: false, value: [3, 6, 9], default: [3, 6, 9], min: null, max: null }),
  ],
};
const NODES = { items: [{ id: 1, station_code: "ST001", name: "Trạm Bách Khoa", is_public: true }, { id: 2, station_code: "ST002", name: "Nội bộ", is_public: false }], page: 1, page_size: 200, total: 2 };

describe("Cấu hình", () => {
  it("chia nhóm, nhóm dự báo chỉ xem; chỉ gửi khóa đã đổi; lỗi 422 hiện cạnh trường", async () => {
    const api = mockAdminApi({
      "GET /admin/settings": SETTINGS,
      "/admin/nodes": NODES,
      "PATCH /admin/settings": { status: 422, body: { error: { code: "INVALID_SETTINGS", message: "Cấu hình không hợp lệ", details: { fields: { gateway_offline_after_s: "Trong khoảng 300–86400" } } } } },
    });
    renderAdmin(<ConfigPage />, { url: "/admin/config" });
    expect(await screen.findByText("Thông báo Telegram")).toBeInTheDocument();
    expect(screen.getByText("Dự báo (chỉ xem)")).toBeInTheDocument();
    expect(screen.getByText("3, 6, 9")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Mốc dự báo công khai/)).toBeNull(); // không có ô nhập
    const station = await screen.findByLabelText("Trạm mặc định");
    expect(within(station).getByRole("option", { name: "ST001 · Trạm Bách Khoa" })).toBeInTheDocument();
    expect(within(station).queryByRole("option", { name: /ST002/ })).toBeNull(); // chỉ trạm công khai

    const save = screen.getByRole("button", { name: "Lưu thay đổi" });
    expect(save).toBeDisabled();
    const input = screen.getByLabelText("Gateway mất kết nối sau (giây)");
    await userEvent.clear(input);
    await userEvent.type(input, "100");
    expect(screen.getByText("1 thay đổi chưa lưu")).toBeInTheDocument();
    await userEvent.click(save);
    expect(await screen.findByText("Trong khoảng 300–86400")).toBeInTheDocument();
    expect(calls(api).find(([k]) => k === "PATCH /admin/settings")?.[1]).toEqual({ values: { gateway_offline_after_s: 100 } });
  });

  it("lưu thành công cập nhật giá trị mới; số không hợp lệ báo tại chỗ, không gọi API", async () => {
    const saved = { ...SETTINGS, items: SETTINGS.items.map((i) => (i.key === "telegram_enabled" ? { ...i, value: false, updated_by: "tester", updated_at: "2026-11-05T09:00:00+07:00" } : i)) };
    const api = mockAdminApi({ "GET /admin/settings": SETTINGS, "/admin/nodes": NODES, "PATCH /admin/settings": { changed: ["telegram_enabled"], items: saved.items } });
    renderAdmin(<ConfigPage />, { url: "/admin/config" });
    const input = await screen.findByLabelText("Gateway mất kết nối sau (giây)");
    await userEvent.clear(input);
    await userEvent.type(input, "abc");
    await userEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect(await screen.findByText("Phải là số nguyên")).toBeInTheDocument();
    expect(calls(api).some(([k]) => k === "PATCH /admin/settings")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Hoàn tác" }));
    await userEvent.click(screen.getByLabelText("Gửi cảnh báo qua Telegram"));
    await userEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect(await screen.findByText(/Đã lưu 1 thay đổi/)).toBeInTheDocument();
    expect(calls(api).find(([k]) => k === "PATCH /admin/settings")?.[1]).toEqual({ values: { telegram_enabled: false } });
    expect(screen.getByLabelText("Gửi cảnh báo qua Telegram")).not.toBeChecked();
    expect(screen.getByText(/Sửa bởi tester/)).toBeInTheDocument();
  });

  it("gửi tin thử: lỗi kênh Telegram hiện thông điệp của backend", async () => {
    mockAdminApi({ "GET /admin/settings": SETTINGS, "/admin/nodes": NODES, "POST /admin/system/notify-test": { status: 502, body: { error: { code: "NOTIFY_FAILED", message: "Không gửi được tin Telegram: kênh chưa cấu hình" } } } });
    renderAdmin(<ConfigPage />, { url: "/admin/config" });
    await userEvent.click(await screen.findByRole("button", { name: "Gửi tin thử" }));
    expect(await screen.findByText("Không gửi được tin Telegram: kênh chưa cấu hình")).toBeInTheDocument();
  });
});

const ROW: CompletenessRow = { id: 1, station_code: "ST001", name: "Trạm Bách Khoa", status: "active", is_simulated: false, samples: [58, null, 0], excluded: [2, 0, 5], coverage: [0.97, null, 0] };
const HOURS = ["2026-11-05T09:00:00+07:00", "2026-11-05T10:00:00+07:00", "2026-11-05T11:00:00+07:00"];

describe("Dữ liệu", () => {
  it("thang màu và chữ thay thế từng ô (có dữ liệu / không có / bị loại hết)", () => {
    expect(coverageBin(0.97).label).toBe("Từ 95 %");
    expect(coverageBin(0).label).toBe("Dưới 25 %");
    expect(coverageBin(0.5).label).toBe("50–75 %");
    expect(cellText(ROW, HOURS[0], 0)).toMatch(/ST001.*58 mẫu, độ phủ 97 %, 2 bản ghi bị loại/);
    expect(cellText(ROW, HOURS[1], 1)).toMatch(/không có dữ liệu$/);
    expect(cellText(ROW, HOURS[2], 2)).toMatch(/0 mẫu, độ phủ 0 %, 5 bản ghi bị loại/);
    expect(cellText({ ...ROW, samples: [60], coverage: [null] }, HOURS[0], 0)).toMatch(/không đo độ phủ \(nạp từ CSV\)$/);
  });

  it("heatmap: ô liên kết tới dữ liệu thô của đúng giờ; bảng tóm tắt; tải CSV với khoảng ngày giờ Việt Nam", async () => {
    const api = mockAdminApi({
      "/admin/data/completeness": { from: "2026-11-05T08:00:00+07:00", to: "2026-11-05T11:00:00+07:00", hours: HOURS, nodes: [ROW] },
      "/admin/nodes": NODES,
      "/admin/data/export.csv": "time,AQI\n",
    });
    const createUrl = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
    renderAdmin(<DataPage />, { url: "/admin/data", role: "operator" });
    const cell = await screen.findByRole("link", { name: /58 mẫu/ });
    const href = new URL(cell.getAttribute("href") ?? "", "http://x");
    expect(href.pathname).toBe("/admin/nodes/1");
    expect(Date.parse(href.searchParams.get("from") ?? "")).toBe(Date.parse("2026-11-05T08:00:00+07:00"));
    expect(Date.parse(href.searchParams.get("to") ?? "")).toBe(Date.parse(HOURS[0]));
    expect(screen.getByText("2/3")).toBeInTheDocument(); // giờ có dữ liệu
    expect(screen.getByText("7")).toBeInTheDocument(); // bản ghi bị loại
    await userEvent.hover(cell);
    expect(screen.getByTestId("heatmap-info")).toHaveTextContent("58 mẫu");

    await userEvent.clear(screen.getByLabelText("Từ ngày"));
    await userEvent.type(screen.getByLabelText("Từ ngày"), "2026-11-01");
    await userEvent.clear(screen.getByLabelText("Đến hết ngày"));
    await userEvent.type(screen.getByLabelText("Đến hết ngày"), "2026-11-03");
    await userEvent.click(screen.getByRole("button", { name: "Tải CSV" }));
    await waitFor(() => expect(createUrl).toHaveBeenCalled());
    const url = new URL(String(api.mock.calls.find(([u]) => String(u).includes("export.csv"))?.[0]), "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({ node_id: "1", resolution: "hour", from: "2026-11-01T00:00:00+07:00", to: "2026-11-04T00:00:00+07:00" });
    expect(await screen.findByText("Đã tải export_hour.csv.")).toBeInTheDocument();
  });
});
