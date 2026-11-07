import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

// A7 (dữ liệu), A8 (cấu hình), A9 (người dùng) trên backend test: scripts.e2e_seed có ST001 với giờ đã đóng và các
// tài khoản e2e_admin / e2e_operator.
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
test.skip(!PASSWORD, "cần E2E_ADMIN_PASSWORD của backend test");

async function signIn(page: Page, path: string, username: string, password = PASSWORD) {
  await page.goto(path);
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("A7: heatmap độ phủ, bấm ô xem dữ liệu thô của giờ đó; tải CSV theo giờ đúng schema dataset.csv", async ({ page }) => {
  await signIn(page, "/admin/data", "e2e_operator");
  const heatmap = page.getByRole("table", { name: "Heatmap độ phủ dữ liệu" });
  await expect(heatmap.getByRole("rowheader", { name: /ST001/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Chú giải độ phủ" })).toContainText("Không có dữ liệu");
  await noOverflow(page); // lưới rộng cuộn trong khung, không tràn trang

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tải CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^ST\d{3}_hour_\d{8}-\d{8}\.csv$/);
  const text = await readFile(await file.path(), "utf8");
  expect(text.split("\n")[0]).toBe("time,AQI,pm10,pm2_5,Humidity,Temperature");
  await expect(page.getByText(/Đã tải ST\d{3}_hour_/)).toBeVisible();

  await heatmap.getByRole("link", { name: /^ST001, .*\d+ mẫu/ }).last().click();
  await expect(page).toHaveURL(/\/admin\/nodes\/\d+\?from=.*&to=/);
  await expect(page.getByRole("heading", { name: /^Dữ liệu thô \d/ })).toBeVisible();
});

test("A8: operator không thấy Cấu hình; admin sửa một khóa, tải lại vẫn thấy giá trị mới", async ({ page, browser }, info) => {
  const op = await browser.newPage();
  await signIn(op, "/admin/config", "e2e_operator");
  await expect(op.getByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
  await expect(op.getByRole("link", { name: "Cấu hình" })).toHaveCount(0);
  await expect(op.getByRole("link", { name: "Người dùng" })).toHaveCount(0);
  await op.close();

  await signIn(page, "/admin/config", "e2e_admin");
  const field = page.getByLabel("Cách ly địa chỉ LoRa của node ngưng hoạt động (ngày)");
  await expect(field).toBeVisible();
  await expect(page.getByText("Dự báo (chỉ xem)")).toBeVisible();
  await noOverflow(page);
  test.skip(info.project.name !== "desktop", "đổi cấu hình trong DB: chỉ chạy một lần");

  const before = await field.inputValue();
  await field.fill("999");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Trong khoảng 0–365" })).toBeVisible(); // lỗi cạnh trường

  await field.fill("45");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByText(/Đã lưu 1 thay đổi/)).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue("45");
  await expect(page.getByText(/Sửa bởi e2e_admin/).first()).toBeVisible();

  await field.fill(before); // trả lại để không ảnh hưởng lần chạy sau
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByText(/Đã lưu 1 thay đổi/)).toBeVisible();
});

test("A9: tạo người dùng → đăng nhập được → khóa tài khoản → phiên của họ bị thu hồi", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "tạo tài khoản trong DB: chỉ chạy một lần");
  const username = `e2e_user_${Date.now().toString(36)}`;
  const password = "e2e-user-password-1";

  await signIn(page, "/admin/users", "e2e_admin");
  await page.getByRole("button", { name: "Thêm người dùng" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên đăng nhập").fill(username);
  await dialog.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await dialog.getByLabel("Họ tên").fill("Người dùng E2E");
  await dialog.getByRole("button", { name: "Thêm người dùng" }).click();
  await expect(page.getByText(`Đã thêm tài khoản ${username}.`)).toBeVisible();
  await noOverflow(page);

  const other = await browser.newPage();
  await signIn(other, "/admin/nodes", username, password);
  await expect(other.getByRole("heading", { name: "Node", exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("row", { name: new RegExp(username) })).toContainText("1"); // một phiên đang mở
  await page.getByRole("button", { name: `Sửa ${username}` }).click();
  await dialog.getByLabel("Cho phép đăng nhập").click();
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByRole("row", { name: new RegExp(username) })).toContainText("Đã khóa");

  await expect(other).toHaveURL(/\/admin\/login/, { timeout: 20_000 }); // SSE auth_end → về trang đăng nhập
  await expect(other.getByText(/Phiên đăng nhập đã kết thúc/)).toBeVisible();
  await other.getByLabel("Tên đăng nhập").fill(username);
  await other.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await other.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(other.getByRole("alert")).toBeVisible(); // tài khoản bị khóa không đăng nhập lại được
  await other.close();

  await page.getByRole("button", { name: `Xóa ${username}` }).click();
  await page.getByRole("button", { name: "Xóa tài khoản" }).click();
  await expect(page.getByText(`Đã xóa tài khoản ${username}.`)).toBeVisible();
});
