import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminGateway, GatewayKey } from "@/admin/api/types";
import { calls, mockAdminApi, renderAdmin } from "@/admin/test/render";
import { GatewayDetailPage, keyStatus } from "./GatewaysPage";

afterEach(() => vi.unstubAllGlobals());

const KEY0: GatewayKey = {
  version: 0, has_claim: false, claim_window_until: null, claimed_at: null, claimed_ip: null, delivered_at: null,
  confirmed_at: null, counter: 0, master_ready: true,
}; // fmt: skip

function gateway(key: Partial<GatewayKey> = {}, over: Partial<AdminGateway> = {}): AdminGateway {
  return {
    id: "GW_001", lora_network_id: 1, name: "Gateway C1", location_desc: null, latitude: null, longitude: null, status: "active",
    registered_via: "provision", connectivity: "online", sends_msg_id: true, last_seen_at: null, last_heartbeat_at: null,
    last_telemetry_at: null, telemetry_rejected_since: null, last_ip: null, approved_at: null, first_data_at: null, retired_at: null,
    key: { ...KEY0, ...key }, ...over,
  }; // fmt: skip
}

function mock(gw: AdminGateway, extra: Record<string, unknown> = {}) {
  return mockAdminApi({
    "GET /admin/gateways/GW_001": gw, "/admin/gateways/GW_001/nodes": [], "/admin/gateways/GW_001/batches": { items: [], total: 0, page: 1, page_size: 20 },
    ...extra,
  }); // fmt: skip
}

describe("Khóa thiết bị của Gateway", () => {
  it("mô tả đúng từng bước của việc cấp khóa", () => {
    expect(keyStatus(KEY0)).toMatch(/Chưa cấp khóa riêng/);
    expect(keyStatus({ ...KEY0, master_ready: false })).toMatch(/GATEWAY_KEY_MASTER/);
    expect(keyStatus({ ...KEY0, version: 1, claim_window_until: "2026-11-12T10:30:00+07:00" })).toMatch(/chờ Gateway gửi mã nhận khóa/);
    expect(keyStatus({ ...KEY0, version: 1 })).toMatch(/hết hạn mà Gateway chưa gửi mã/);
    expect(keyStatus({ ...KEY0, version: 2, has_claim: true })).toMatch(/phiên bản 2, chờ Gateway lấy khóa/);
    expect(keyStatus({ ...KEY0, version: 1, has_claim: true, delivered_at: "x" })).toMatch(/chờ request ký đầu tiên/);
    expect(keyStatus({ ...KEY0, version: 1, has_claim: true, delivered_at: "x", confirmed_at: "y" })).toMatch(/secret chung bị từ chối/);
  });

  it("admin cấp lại khóa qua hộp xác nhận; không hiện khóa hay mã nhận khóa", async () => {
    const gw = gateway({ version: 1, has_claim: true, claimed_ip: "10.0.0.9", claimed_at: "2026-11-12T09:00:00+07:00",
                         delivered_at: "2026-11-12T09:01:00+07:00", confirmed_at: "2026-11-12T09:02:00+07:00", counter: 1234 }); // fmt: skip
    const api = mock(gw, { "POST /admin/gateways/GW_001/key": gateway({ version: 2, has_claim: true }) });
    renderAdmin(<GatewayDetailPage />, { url: "/admin/gateways/GW_001", path: "/admin/gateways/:id" });
    expect(await screen.findByText("Khóa thiết bị")).toBeInTheDocument();
    expect(screen.getByTestId("key-status")).toHaveTextContent("Đang dùng khóa riêng");
    expect(screen.getByText(/Đã có · nhận lúc .* từ 10\.0\.0\.9/)).toBeInTheDocument();
    expect(screen.getByText("1.234")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cấp lại khóa" }));
    expect(calls(api).some(([k]) => k === "POST /admin/gateways/GW_001/key")).toBe(false); // chưa xác nhận
    expect(await screen.findByText(/Khóa cũ hết hiệu lực ngay/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Cấp lại khóa" }).at(-1)!);
    await waitFor(() => expect(calls(api).some(([k]) => k === "POST /admin/gateways/GW_001/key")).toBe(true));
    expect(await screen.findByText("Đã cấp khóa cho GW_001.")).toBeInTheDocument();
  });

  it("Gateway cũ chưa có mã: nút Cấp khóa giải thích cửa sổ 30 phút", async () => {
    mock(gateway());
    renderAdmin(<GatewayDetailPage />, { url: "/admin/gateways/GW_001", path: "/admin/gateways/:id" });
    await userEvent.click(await screen.findByRole("button", { name: "Cấp khóa" }));
    expect(await screen.findByText(/Mở cửa sổ 30 phút/)).toBeInTheDocument();
  });

  it("operator, Gateway chưa duyệt hoặc máy chủ chưa có khóa gốc: không có nút cấp khóa", async () => {
    for (const [gw, role] of [[gateway(), "operator"], [gateway({}, { status: "pending" }), "admin"], [gateway({ master_ready: false }), "admin"]] as const) {
      mock(gw);
      const view = renderAdmin(<GatewayDetailPage />, { url: "/admin/gateways/GW_001", path: "/admin/gateways/:id", role });
      expect(await screen.findByText("Khóa thiết bị")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Cấp (lại )?khóa/ })).toBeNull();
      view.unmount();
      vi.unstubAllGlobals();
    }
  });
});
