import { expect, type Page, test } from "@playwright/test";

// Các trang quản trị (E4) trên backend test đã seed bằng `python -m scripts.e2e_seed` (DB aqi_test).
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const GATEWAY_SECRET = process.env.E2E_GATEWAY_SECRET ?? "";
const HAS_MODEL = process.env.E2E_HAS_MODEL === "1";
test.skip(!PASSWORD, "cần E2E_ADMIN_PASSWORD của backend test");

async function signIn(page: Page, path: string, username: string) {
  await page.goto(path);
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("A3 + A5: Gateway lạ gửi dữ liệu → chờ duyệt → operator duyệt Gateway và node → trạm lên bản đồ; sửa thông tin, không xóa được", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "tạo thiết bị mới trong DB: chỉ chạy một lần");
  test.skip(!GATEWAY_SECRET, "cần E2E_GATEWAY_SECRET (khóa Gateway của backend test)");
  const suffix = Date.now().toString(36).slice(-6).toUpperCase();
  const gatewayId = `GWA3${suffix}`; // mỗi lần chạy là một Gateway lạ mới (tối đa 15 ký tự)
  const deviceCode = `NODE_${String(100 + (Date.now() % 150)).padStart(3, "0")}`;
  const stationName = `Trạm A3 ${suffix}`;

  const sent = await page.request.post("/api/v1/telemetry", {
    data: { gateway_id: gatewayId, secret: GATEWAY_SECRET, data: [{ node_id: deviceCode, msg_id: 1, pm25: 35.5, pm10: 50, co2: 600, tvoc: 80, temperature: 30, humidity: 70, battery: 88, rssi: 0 }] },
  });
  expect(sent.status()).toBe(200);

  await signIn(page, "/admin/devices/pending", "e2e_operator");
  await expect(page.getByRole("heading", { name: "Thiết bị chờ duyệt" })).toBeVisible();
  const gw = page.locator("article").filter({ has: page.getByRole("heading", { name: new RegExp(`^${gatewayId} · `) }) });
  await expect(gw).toContainText("1 bản ghi đang cách ly");
  await gw.getByRole("button", { name: "Duyệt" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Duyệt Gateway" }).click();
  await expect(page.getByText(`Đã duyệt Gateway ${gatewayId}.`)).toBeVisible();

  await page.getByRole("button", { name: new RegExp(`^Duyệt ST\\d+ · ${deviceCode}$`) }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên trạm").fill(stationName);
  await dialog.getByLabel("Khu vực").fill("Hai Bà Trưng");
  await dialog.getByLabel("Vĩ độ").fill("21,0045"); // dấu phẩy thập phân kiểu Việt Nam vẫn được nhận
  await dialog.getByLabel("Kinh độ").fill("105.8452");
  await dialog.getByRole("button", { name: "Duyệt node" }).click();
  await expect(page.getByText(/^Đã duyệt ST\d+\.$/)).toBeVisible();
  const stationCode = (await page.getByText(/^Đã duyệt ST\d+\.$/).textContent())!.match(/ST\d+/)![0];

  await page.goto("/map");
  await expect(page.getByRole("button", { name: new RegExp(stationName) })).toBeVisible();

  // A5: sửa chi tiết node; operator không có nút xóa hẳn (P7)
  await page.goto(`/admin/nodes?q=${stationCode}`);
  await page.getByRole("link", { name: new RegExp(stationCode) }).first().click();
  await expect(page.getByRole("heading", { name: `${stationCode} · ${stationName}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Xóa" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sửa thông tin" }).click();
  await page.getByRole("dialog").getByLabel("Địa chỉ").fill("Số 1 Đại Cồ Việt");
  await page.getByRole("dialog").getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByText("Đã lưu thông tin trạm.")).toBeVisible();
  await expect(page.getByText("Số 1 Đại Cồ Việt")).toBeVisible();

  // Dọn: ngưng hoạt động để trạm rời trang công khai (các spec công khai đếm đúng 2 trạm)
  await page.getByRole("button", { name: "Ngưng hoạt động" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Ngưng hoạt động" }).click();
  await expect(page.getByText(`Đã ngưng hoạt động ${stationCode}.`)).toBeVisible();
  await page.goto("/map");
  await expect(page.locator(".map-marker")).toHaveCount(2);
});

test("A6: trang AI/Dự báo — model, chạy ngay, dự báo từ CSV (thiếu file, quá cỡ, sai nội dung)", async ({ page }, info) => {
  await signIn(page, "/admin/forecast", "e2e_admin");
  await expect(page.getByRole("heading", { name: "AI / Dự báo" })).toBeVisible();
  if (HAS_MODEL) {
    await expect(page.getByText("Đang dùng", { exact: true })).toBeVisible();
  } else {
    await expect(page.getByText("Chưa có model", { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Quét model" })).toBeVisible(); // admin mới thấy

  if (info.project.name === "desktop") { // backend giới hạn chạy tay 1 lần/phút/trạm
    await page.getByRole("button", { name: "Chạy ngay ST003" }).click();
    if (HAS_MODEL) await expect(page.getByText(/^Đã chạy cho giờ .*ST003/)).toBeVisible();
    else await expect(page.getByRole("alert").filter({ hasText: "Chưa có model đang dùng." })).toBeVisible(); // 503 MODEL_NOT_LOADED
  }

  const csv = page.getByLabel("File CSV");
  await page.getByRole("button", { name: "Dự báo", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Chọn file CSV.");
  await csv.setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x61) });
  await page.getByRole("button", { name: "Dự báo", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("File quá lớn (tối đa 5 MB).");
  await csv.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
  await page.getByRole("button", { name: "Dự báo", exact: true }).click();
  await expect(page.getByRole("alert")).not.toHaveText(/Chọn file|File quá lớn/); // thông điệp lỗi của backend
  await noHorizontalOverflow(page);
});

test("operator: trang AI/Dự báo không có quét/kích hoạt model; các trang quản trị không tràn ngang", async ({ page }) => {
  await signIn(page, "/admin/forecast", "e2e_operator");
  await expect(page.getByRole("heading", { name: "AI / Dự báo" })).toBeVisible();
  await expect(page.getByText("Trạng thái từng trạm", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quét model" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Kích hoạt" })).toHaveCount(0);
  for (const [path, heading] of [
    ["/admin", "Tổng quan"], ["/admin/nodes", "Node"], ["/admin/gateways", "Gateway"],
    ["/admin/telemetry-logs", "Nhật ký telemetry"], ["/admin/system", "Hệ thống"], ["/admin/logs", "Nhật ký thao tác"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await noHorizontalOverflow(page);
  }
});
