import { expect, test } from "@playwright/test";

// Chuyển động (E2) và cập nhật realtime trên backend test đã seed (scripts.e2e_seed). Khóa Gateway chỉ dành cho
// backend E2E (biến E2E_GATEWAY_SECRET, khớp GATEWAY_SECRETS của backend test), không phải khóa thiết bị thật.
const GATEWAY_SECRET = process.env.E2E_GATEWAY_SECRET ?? "";

test("reduced motion: nội dung hiện ngay, không trượt", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?station=ST001");
  const block = page.locator(".overview > div").filter({ has: page.locator(".ov-grid") }).first();
  await expect(block).toBeVisible();
  await expect.poll(() => block.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  await expect.poll(() => block.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
});

test("bàn phím: chuyển trang bằng Tab + Enter, focus hiện và trang mới hiện đủ", async ({ page }) => {
  await page.goto("/?station=ST001");
  await expect(page.getByTestId("aqi-hourly")).toBeVisible();
  const mapLink = page.getByRole("link", { name: "Bản đồ" });
  if (!(await mapLink.isVisible())) await page.getByRole("button", { name: "Mở menu" }).click(); // điện thoại: menu ☰
  await mapLink.focus();
  await expect(mapLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/map/);
  await expect(page.getByRole("heading", { name: "Bản đồ chất lượng không khí" })).toBeVisible();
  const list = page.locator(".station-list");
  await expect.poll(() => list.evaluate((el) => Number(getComputedStyle(el.closest("div")!).opacity))).toBe(1);
});

test("SSE: số đo mới cập nhật AQI tức thời tại chỗ, không tải lại trang, thẻ không bị dựng lại", async ({ page }, info) => {
  test.skip(!GATEWAY_SECRET, "cần E2E_GATEWAY_SECRET của backend test");
  await page.goto("/?station=ST001");
  await expect(page.getByRole("status").filter({ hasText: "Trực tiếp" })).toBeVisible();
  const card = page.getByLabel("Chỉ số chất lượng không khí");
  await card.evaluate((el) => el.setAttribute("data-probe", "same"));
  const before = await page.getByTestId("aqi-instant").innerText();
  const r = await page.request.post("/api/v1/telemetry", {
    data: { gateway_id: "GW_E2E", secret: GATEWAY_SECRET,
      // mỗi project một giá trị (dùng chung DB): khác số đo đang hiển thị, không bị coi là bản trùng
      data: [{ node_id: "NODE_001", pm25: info.project.name === "mobile" ? 99.5 : 150.4, pm10: 190.0, co2: 900, tvoc: 150,
               temperature: 31.0, humidity: 70.0, battery: 80, rssi: 0, msg_id: Date.now() % 256 }] },
  }); // fmt: skip
  expect(r.ok()).toBe(true);
  expect((await r.json()).accepted).toBe(1);
  const expected = String((await (await page.request.get("/api/v1/public/stations/ST001")).json()).latest.aqi_instant);
  expect(expected).not.toBe(before);
  await expect(page.getByTestId("aqi-instant")).toHaveText(expected, { timeout: 5_000 });
  await expect(card).toHaveAttribute("data-probe", "same"); // cùng phần tử DOM: chỉ số đổi tại chỗ
});
