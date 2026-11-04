import { expect, type Page, test } from "@playwright/test";

// A4 — xử lý cảnh báo trên backend test: scripts.e2e_seed tạo quy tắc mặc định và một cảnh báo "Pin yếu" đang mở ở ST002.
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
test.skip(!PASSWORD, "cần E2E_ADMIN_PASSWORD của backend test");

async function signIn(page: Page, path: string, username: string) {
  await page.goto(path);
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test("A4: thấy cảnh báo ở tổng quan và thanh bên, xác nhận rồi đóng tay; operator không sửa được quy tắc", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "đổi trạng thái cảnh báo trong DB: chỉ chạy một lần");
  await signIn(page, "/admin", "e2e_operator");
  const recent = page.getByRole("list", { name: "Cảnh báo đang mở" });
  await expect(recent.getByRole("link", { name: /Pin yếu/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Cảnh báo 1 cảnh báo đang mở/ })).toBeVisible(); // huy hiệu thanh bên

  await recent.getByRole("link", { name: /Pin yếu/ }).click();
  await expect(page).toHaveURL(/\/admin\/alerts\?alert=\d+/);
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Mở cảnh báo").first()).toBeVisible();
  await sheet.getByRole("button", { name: "Xác nhận" }).click();
  await sheet.getByLabel(/Ghi chú khi xác nhận/).fill("Đã báo thay pin");
  await sheet.getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.getByText("Đã xác nhận cảnh báo.")).toBeVisible();
  await expect(sheet.getByText("Đã báo thay pin", { exact: true })).toBeVisible(); // ô Ghi chú

  await sheet.getByRole("button", { name: "Đóng tay" }).click();
  await sheet.getByRole("button", { name: "Đóng cảnh báo" }).click();
  await expect(page.getByText("Đã đóng cảnh báo.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Không có cảnh báo nào đang mở")).toBeVisible();

  await page.getByRole("tab", { name: "Lịch sử" }).click();
  await expect(page.getByRole("cell", { name: /\(tay\)/ })).toBeVisible();
  await page.getByRole("tab", { name: "Quy tắc" }).click();
  await expect(page.getByText("Chỉ quản trị viên được sửa quy tắc.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm quy tắc" })).toHaveCount(0);
});

test("admin: quy tắc sai bị từ chối với lý do; trang Cảnh báo không tràn ngang", async ({ page }) => {
  await signIn(page, "/admin/alerts?tab=rules", "e2e_admin");
  await expect(page.getByRole("cell", { name: /AQI ≥ 151 \(hết khi < 141\)/ })).toBeVisible();
  await page.getByRole("button", { name: "Thêm quy tắc" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên quy tắc").fill("Thử ngưỡng sai");
  await dialog.getByLabel("Ngưỡng mở").fill("100");
  await dialog.getByLabel("Ngưỡng hết").fill("120"); // ngưỡng hết vượt ngưỡng mở → backend từ chối
  await dialog.getByRole("button", { name: "Thêm quy tắc" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Ngưỡng hết không được vượt ngưỡng mở");
  await dialog.getByRole("button", { name: "Hủy" }).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
