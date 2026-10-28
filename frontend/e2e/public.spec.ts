import { expect, type Page, test } from "@playwright/test";

// Chạy trên backend test đã seed bằng `python -m scripts.e2e_seed` (DB aqi_test): ST001 trạm thật, ST002 chưa có
// tọa độ (không công khai), ST003 trạm mô phỏng có dự báo khi backend có model (E2E_HAS_MODEL=1).
const HAS_MODEL = process.env.E2E_HAS_MODEL === "1";

/** Ghi lại mọi request API để kiểm tra trang công khai không còn gọi API dev. */
function trackApi(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) urls.push(new URL(r.url()).pathname);
  });
  return urls;
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("Tổng quan trạm thật: AQI giờ là số chính, AQI tức thời phụ, realtime mở, không gọi API dev", async ({ page }) => {
  const api = trackApi(page);
  await page.goto("/?station=ST001");
  await expect(page.getByRole("heading", { name: "Chất lượng không khí tại Trạm Bách Khoa" })).toBeVisible();
  await expect(page.getByTestId("aqi-hourly")).toHaveText(/^\d+$/);
  await expect(page.getByTestId("aqi-instant")).toHaveText(/^\d+$/);
  await expect(page.getByRole("status").filter({ hasText: "Trực tiếp" })).toBeVisible();
  await expect(page.getByText("Thời tiết", { exact: true })).toHaveCount(0); // backend test không có WEATHER_API_KEY → 503
  await noHorizontalOverflow(page);
  expect(api.some((u) => u.startsWith("/api/v1/dev/"))).toBe(false);
  expect(api).toContain("/api/v1/stream/public");
});

test("Trạm mô phỏng: nhãn Mô phỏng và dự báo (hoặc thông điệp khi chưa có model)", async ({ page }) => {
  await page.goto("/?station=ST003");
  await expect(page.locator(".tag--sim").first()).toHaveText("Mô phỏng");
  if (HAS_MODEL) {
    await expect(page.getByText("+3 giờ")).toBeVisible();
    await expect(page.getByText(/Sai số trung bình khoảng ±\d+/).first()).toBeVisible();
    await page.getByRole("button", { name: /Xem đủ \d+ mốc/ }).click();
    await expect(page.getByRole("table")).toBeVisible();
  } else {
    await expect(page.getByText("Chưa có dự báo cho trạm này.")).toBeVisible();
  }
});

test("Trạm chưa công khai không hiện, không tự nhảy sang trạm khác; chọn trạm thì đổi URL", async ({ page }) => {
  await page.goto("/?station=ST002");
  await expect(page.getByRole("heading", { name: "Không tìm thấy trạm ST002" })).toBeVisible();
  await expect(page.getByTestId("aqi-hourly")).toHaveCount(0);
  await page.getByRole("combobox").selectOption("ST001");
  await expect(page).toHaveURL(/station=ST001/);
  await expect(page.getByRole("heading", { name: /Trạm Bách Khoa/ })).toBeVisible();
});

test("Bản đồ: chỉ trạm công khai, bấm trạm mở popup có liên kết theo mã trạm", async ({ page }) => {
  await page.goto("/map");
  await expect(page.locator(".map-marker")).toHaveCount(2);
  await page.getByRole("button", { name: /Trạm Bách Khoa/ }).click();
  const popup = page.locator(".map-popup");
  await expect(popup).toContainText("ST001");
  await expect(popup.getByRole("link", { name: "Lịch sử" })).toHaveAttribute("href", "/history?station=ST001");
  await expect(page).toHaveURL(/station=ST001/);
  await noHorizontalOverflow(page);
});

test("Lịch sử: đổi khoảng gọi đúng độ phân giải; khoảng quá dài có gợi ý", async ({ page }) => {
  await page.goto("/history?station=ST001");
  await expect(page.getByText("AQI 5 phút trung bình")).toBeVisible();
  const hourly = page.waitForRequest((r) => r.url().includes("/series") && r.url().includes("resolution=hour"));
  await page.getByRole("button", { name: "7 ngày" }).click();
  await hourly;
  await expect(page.getByText("AQI giờ trung bình")).toBeVisible();

  await page.getByRole("button", { name: "Tùy chọn" }).click();
  await page.getByRole("button", { name: "Số đo thô" }).click();
  await page.getByLabel("Từ", { exact: true }).fill("2026-01-01T00:00");
  await expect(page.getByRole("status").filter({ hasText: "Khoảng thời gian quá dài" })).toBeVisible();
  await noHorizontalOverflow(page);
});
