import { expect, type Page, test } from "@playwright/test";

// Khung quản trị (E3) trên backend test: tài khoản e2e_* do scripts.e2e_seed tạo với E2E_ADMIN_PASSWORD (chỉ test).
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
test.skip(!PASSWORD, "cần E2E_ADMIN_PASSWORD của backend test");

async function signIn(page: Page, username = "e2e_admin", password = PASSWORD) {
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test("A1: chưa đăng nhập → trang đăng nhập kèm next; đăng nhập về đúng trang; đăng xuất", async ({ page }) => {
  await page.goto("/admin/profile");
  await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fprofile/);
  await signIn(page);
  await expect(page).toHaveURL(/\/admin\/profile$/);
  await expect(page.getByRole("heading", { name: "Tài khoản & phiên" })).toBeVisible();
  await expect(page.getByText("Phiên này", { exact: true })).toBeVisible(); // refresh cookie Secure được trình duyệt giữ và gửi lại
  await expect(page.getByRole("status").filter({ hasText: "Trực tiếp" })).toBeVisible(); // /stream/admin với Bearer
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0); // bảng cuộn trong khung của nó, trang không tràn ngang
  await page.getByRole("button", { name: "Menu tài khoản" }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(page.getByText("Bạn đã đăng xuất.")).toBeVisible();
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login/); // cookie đã bị xóa: không khôi phục được phiên
});

test("sai mật khẩu 5 lần → tài khoản bị khóa, báo thời điểm thử lại", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "chỉ chạy một lần: khóa tài khoản 15 phút");
  await page.goto("/admin/login");
  for (let i = 0; i < 5; i++) {
    await signIn(page, "e2e_locktest", "sai-mat-khau");
    await expect(page.getByRole("alert")).toBeVisible();
  }
  await expect(page.getByRole("alert")).toContainText("Thử lại sau");
});

test("hai tab: khôi phục phiên bằng cookie, tải lại đồng thời không thu hồi phiên, đăng xuất ở một tab", async ({ context }) => {
  const a = await context.newPage();
  await a.goto("/admin/login");
  await signIn(a);
  await expect(a.getByRole("heading", { name: "Khu quản trị" })).toBeVisible();
  const b = await context.newPage();
  await b.goto("/admin/profile");
  await expect(b.getByRole("heading", { name: "Tài khoản & phiên" })).toBeVisible();

  await Promise.all([a.reload(), b.reload()]); // hai refresh cùng lúc: Web Locks + ân hạn backend
  await expect(a.getByRole("heading", { name: "Khu quản trị" })).toBeVisible();
  await expect(b.getByRole("heading", { name: "Tài khoản & phiên" })).toBeVisible();
  await b.reload();
  await expect(b.getByText("Phiên này", { exact: true })).toBeVisible(); // phiên vẫn còn hiệu lực

  await a.getByRole("button", { name: "Menu tài khoản" }).click();
  await a.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(b.getByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible(); // BroadcastChannel
  await expect(b.getByText("Tài khoản & phiên")).toHaveCount(0); // không còn dữ liệu của phiên cũ
});

test("trang công khai giữ nguyên giao diện sau khi ghé khu quản trị", async ({ page }) => {
  await page.goto("/?station=ST001");
  await expect(page.getByTestId("aqi-hourly")).toBeVisible();
  const styles = () =>
    page.evaluate(() => {
      const pick = (sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return [cs.fontFamily, cs.fontSize, cs.color, cs.backgroundColor, cs.borderTopWidth, cs.padding].join("|");
      };
      return { body: pick("body"), h1: pick("h1"), btn: pick(".btn--primary"), card: pick(".card"), admin: "admin" in document.body.dataset };
    });
  const before = await styles();
  // Điều hướng trong SPA (không tải lại trang): CSS của khu Admin đã nạp vẫn nằm trên trang khi quay lại
  await page.evaluate(() => {
    history.pushState({}, "", "/admin/login");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
  expect(await page.evaluate(() => [...document.styleSheets].some((s) => (s.href ?? "").includes("AdminApp")))).toBe(true);
  await page.evaluate(() => history.back());
  await expect(page.getByTestId("aqi-hourly")).toBeVisible();
  expect(await styles()).toEqual(before);
  expect(before.admin).toBe(false);
});
