import { createHash, createHmac, randomBytes } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

// Khóa riêng của Gateway trên backend test (cần GATEWAY_KEY_MASTER): Gateway cũ chưa có mã nhận khóa → admin
// mở cửa sổ 30 phút → Gateway gửi mã kèm heartbeat, nhận khóa → request ký HMAC được nhận → secret chung bị từ chối.
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const GATEWAY_SECRET = process.env.E2E_GATEWAY_SECRET ?? "";
test.skip(!PASSWORD || !GATEWAY_SECRET, "cần E2E_ADMIN_PASSWORD và E2E_GATEWAY_SECRET của backend test");

async function signIn(page: Page, path: string, username: string) {
  await page.goto(path);
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

/** Headers ký giống firmware: HMAC-SHA256(khóa, "gateway_id\ncounter\nsha256_hex(body)"). */
function signedHeaders(keyHex: string, gatewayId: string, version: number, counter: number, body: string) {
  const digest = createHash("sha256").update(body).digest("hex");
  const signature = createHmac("sha256", Buffer.from(keyHex, "hex")).update(`${gatewayId}\n${counter}\n${digest}`).digest("hex");
  return { "Content-Type": "application/json", "X-Gateway-Id": gatewayId, "X-Key-Version": String(version), "X-Counter": String(counter), "X-Signature": signature };
}

test("Gateway cũ nhận khóa riêng qua cửa sổ admin mở, rồi chỉ còn request ký được nhận", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "tạo Gateway mới trong DB: chỉ chạy một lần");
  const gatewayId = `GWK${Date.now().toString(36).slice(-6).toUpperCase()}`;
  const claim = randomBytes(32).toString("hex");
  const heartbeat = (extra: Record<string, unknown> = {}) =>
    page.request.post("/api/v1/telemetry/heartbeat", { data: { gateway_id: gatewayId, secret: GATEWAY_SECRET, ...extra } });
  expect((await heartbeat()).status()).toBe(200); // Gateway lạ: tự vào danh sách chờ duyệt

  await signIn(page, `/admin/gateways/${gatewayId}`, "e2e_admin");
  await page.getByRole("button", { name: "Duyệt" }).click();
  await expect(page.getByText(`Đã duyệt ${gatewayId}.`)).toBeVisible();
  await expect(page.getByTestId("key-status")).toContainText("Chưa cấp khóa riêng");

  await page.getByRole("button", { name: "Cấp khóa" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cấp khóa" }).click();
  await expect(page.getByTestId("key-status")).toContainText("Đang chờ Gateway gửi mã nhận khóa");

  const delivered = await (await heartbeat({ claim_token: claim })).json();
  expect(delivered.key_version).toBe(1);
  expect(delivered.device_key).toMatch(/^[0-9a-f]{64}$/);

  const body = JSON.stringify({ gateway_id: gatewayId });
  const signed = await page.request.post("/api/v1/telemetry/heartbeat", { headers: signedHeaders(delivered.device_key, gatewayId, 1, 1, body), data: body });
  expect(signed.status()).toBe(200);
  const replay = await page.request.post("/api/v1/telemetry/heartbeat", { headers: signedHeaders(delivered.device_key, gatewayId, 1, 1, body), data: body });
  expect((await replay.json()).code).toBe("REPLAYED");
  const forged = await heartbeat({ claim_token: claim }); // có secret chung cũng không giả được Gateway này nữa
  expect(forged.status()).toBe(401);
  expect((await forged.json()).code).toBe("DEVICE_KEY_REQUIRED");

  await page.reload();
  await expect(page.getByTestId("key-status")).toContainText("Đang dùng khóa riêng");
  await expect(page.getByText("Bộ đếm gần nhất")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cấp lại khóa" })).toBeVisible();
});
