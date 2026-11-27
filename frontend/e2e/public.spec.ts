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
  await expect(page.locator(".wx-glass, #weather-details")).toHaveCount(0); // backend test đặt WEATHER_ENABLED=false → 503
  await noHorizontalOverflow(page);
  expect(api.some((u) => u.startsWith("/api/v1/dev/"))).toBe(false);
  expect(api).toContain("/api/v1/stream/public");
});

test("Thẻ thời tiết: trạng thái trời, gió, UV và lời khuyên; không tràn ngang", async ({ page }) => {
  // Backend E2E không gọi Open-Meteo thật: giả response của API thời tiết đúng định dạng backend trả
  await page.route("**/api/v1/public/stations/ST001/weather*", (route) =>
    route.fulfill({
      json: {
        condition: "thunderstorm", is_day: true, temperature: 31.4, apparent_temperature: 37.2, humidity: 82,
        cloud_cover: 96, precipitation: 3.2, precipitation_minutes: 15, wind_speed: 9.4, wind_gusts: 16.8,
        wind_direction: 270, uv_index: 8, uv_level: "very_high", observed_at: "2026-10-04T14:15:00+07:00",
        source: "open-meteo",
      },
    }),
  ); // fmt: skip
  await page.goto("/?station=ST001");
  // Khối kính mờ ở đầu trang: nhiệt độ, trạng thái trời, gió, UV; bấm thì xuống mục chi tiết
  const glass = page.locator(".wx-glass");
  await expect(glass).toContainText("Dông, sấm sét");
  await expect(glass).toContainText("9,4 m/s · T");
  await glass.click();
  await expect(page).toHaveURL(/#weather-details$/);
  const details = page.getByRole("region", { name: "Thông số thời tiết tại Trạm Bách Khoa" });
  await expect(details).toBeInViewport();
  await expect(details.getByTestId("wx-wind")).toContainText("270° Tây");
  await expect(details.getByTestId("wx-wind")).toContainText("cấp 5 · gió vừa");
  await expect(details.getByTestId("weather-uv")).toContainText("Rất cao");
  await expect(details.getByTestId("weather-uv")).toContainText("Tránh ra nắng từ 10 đến 16 giờ");
  await expect(details).not.toContainText("Độ ẩm");
  await noHorizontalOverflow(page);
  const box = await details.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("Nền ảnh hang Sơn Đoòng phía sau trang công khai, có ghi nguồn ảnh theo giấy phép", async ({ page }) => {
  await page.goto("/map");
  const bg = await page.locator(".city-bg").evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(bg).toMatch(/son-doong-(1920|1200)[^"]*\.webp/);
  const credit = page.locator(".site-foot");
  await expect(credit.getByRole("link", { name: /Son Doong Cave – Trantuanviet/ })).toHaveAttribute("href", /commons\.wikimedia\.org/);
  await expect(credit.getByRole("link", { name: "CC BY-SA 4.0" })).toBeVisible();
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
  await page.getByRole("button", { name: "7 ngày", exact: true }).click();
  await hourly;
  await expect(page.getByText("AQI giờ trung bình")).toBeVisible();

  await page.getByRole("button", { name: "Tùy chọn" }).click();
  await page.getByRole("button", { name: "Số đo thô" }).click();
  await page.getByLabel("Từ", { exact: true }).fill("2026-01-01T00:00");
  await expect(page.getByRole("status").filter({ hasText: "Khoảng thời gian quá dài" })).toBeVisible();
  await noHorizontalOverflow(page);
});

test.describe("Trạm gần bạn", () => {
  test.use({ geolocation: { latitude: 21.0545, longitude: 105.8205 }, permissions: ["geolocation"] });

  test("cho phép định vị → chuyển sang trạm gần nhất (ST003), URL đổi theo", async ({ page }) => {
    await page.goto("/?station=ST001");
    await expect(page.getByRole("heading", { name: "Chất lượng không khí tại Trạm Bách Khoa" })).toBeVisible();
    await page.getByRole("button", { name: "Dùng vị trí của tôi" }).click();
    await expect(page.getByText(/Trạm gần bạn nhất: Mô phỏng Hồ Tây \(ST003\)/)).toBeVisible();
    await expect(page).toHaveURL(/station=ST003/);
    await expect(page.getByRole("heading", { name: "Chất lượng không khí tại Mô phỏng Hồ Tây" })).toBeVisible();
    await noHorizontalOverflow(page);
  });
});

test("không cho phép định vị → giữ trạm đang xem và báo lý do", async ({ page, context }) => {
  await context.clearPermissions();
  await page.goto("/?station=ST001");
  await page.getByRole("button", { name: "Dùng vị trí của tôi" }).click();
  await expect(page.getByText(/chưa cho phép truy cập vị trí|Không lấy được vị trí/)).toBeVisible();
  await expect(page).toHaveURL(/station=ST001/);
});

test("Xếp hạng trạm: chỉ trạm công khai, bấm để đổi trạm; Lịch sử có chu kỳ ngày kèm bảng", async ({ page }) => {
  await page.goto("/?station=ST001");
  const ranking = page.locator("section").filter({ has: page.getByRole("heading", { name: "Xếp hạng trạm" }) });
  const rows = ranking.getByRole("listitem");
  await expect(rows).toHaveCount(2); // ST002 chưa có tọa độ nên không công khai
  await ranking.getByRole("button", { name: "PM2.5" }).click();
  await expect(ranking.getByRole("button", { name: "PM2.5" })).toHaveAttribute("aria-pressed", "true");
  await ranking.getByRole("button", { name: /Mô phỏng Hồ Tây/ }).click();
  await expect(page).toHaveURL(/station=ST003/);
  await noHorizontalOverflow(page);

  await page.goto("/history?station=ST003");
  const profile = page.locator("section").filter({ has: page.getByRole("heading", { name: "Giờ nào trong ngày thường ô nhiễm nhất" }) });
  await expect(profile.getByText(/Cao nhất lúc \d{2}:00/)).toBeVisible();
  await profile.getByText("Xem dạng bảng").click();
  await expect(profile.getByRole("table").getByRole("row")).toHaveCount(25); // tiêu đề + 24 giờ
  await page.getByRole("button", { name: "Chu kỳ ngày tính trên 7 ngày" }).click();
  await expect(profile.getByText(/trong 7 ngày gần nhất/)).toBeVisible();
  await noHorizontalOverflow(page);
});

test("Song ngữ: chọn EN đổi chữ và nhãn từ backend, tải lại vẫn giữ EN; khu quản trị vẫn tiếng Việt", async ({ page }) => {
  await page.goto("/?station=ST001");
  await expect(page.getByRole("heading", { name: "Chất lượng không khí tại Trạm Bách Khoa" })).toBeVisible();
  const enRequest = page.waitForRequest((r) => r.url().includes("/api/v1/public/") && r.headers()["accept-language"] === "en");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await enRequest; // đổi ngôn ngữ → tải lại dữ liệu bằng tiếng Anh (nhãn mức AQI do backend dịch)
  await expect(page.getByRole("heading", { name: "Air quality at Trạm Bách Khoa" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await noHorizontalOverflow(page);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Air quality at Trạm Bách Khoa" })).toBeVisible();
  await page.goto("/history?station=ST001");
  await expect(page.getByRole("heading", { name: "Air quality history" })).toBeVisible();
  await noHorizontalOverflow(page);

  await page.goto("/admin/login");
  await expect(page.getByLabel("Tên đăng nhập")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await page.goto("/?station=ST001");
  await page.getByRole("button", { name: "VI", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Chất lượng không khí tại Trạm Bách Khoa" })).toBeVisible();
});
