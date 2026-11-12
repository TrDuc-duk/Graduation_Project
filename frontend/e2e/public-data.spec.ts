import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

// Trang "API dữ liệu" trên backend test đã seed (ST001 trạm thật có giờ đã đóng, ST003 trạm mô phỏng 120 giờ).
async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("chọn trạm, tải CSV đúng schema dataset.csv, link JSON trả dữ liệu giờ; xem trước có bảng", async ({ page }) => {
  await page.goto("/data?station=ST003");
  await expect(page.getByRole("heading", { name: "Tải dữ liệu và API" })).toBeVisible();
  await expect(page.locator('nav a[href="/data"]')).toHaveAttribute("aria-current", "page"); // trên điện thoại nằm trong menu thu gọn
  const preview = page.locator("section").filter({ has: page.getByRole("heading", { name: "Xem trước" }) });
  await expect(preview.getByRole("table")).toBeVisible();
  await expect(preview.getByText(/giờ có dữ liệu/)).toBeVisible();
  await noHorizontalOverflow(page);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Tải CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^ST003_hourly_\d{8}-\d{8}\.csv$/);
  const lines = (await readFile(await file.path(), "utf8")).trim().split("\n");
  expect(lines[0]).toBe("time,AQI,pm10,pm2_5,Humidity,Temperature");
  expect(lines.length).toBeGreaterThan(1);

  const jsonHref = await page.getByRole("link", { name: "Tải JSON" }).getAttribute("href");
  const body = await (await page.request.get(jsonHref!)).json();
  expect(body.station_id).toBe("ST003");
  expect(body.items.length).toBe(lines.length - 1); // JSON và CSV cùng số giờ
  expect(Object.keys(body.items[0]).sort()).toEqual(["aqi", "hour_end", "humidity", "level", "pm10", "pm25", "temperature"]);
});

test("khoảng ngày quá 31 ngày thì không có link tải; trạm chưa công khai không xuất được", async ({ page }) => {
  await page.goto("/data?station=ST001");
  await expect(page.getByRole("link", { name: "Tải CSV" })).toBeVisible();
  await page.getByLabel("Từ").fill("2026-01-01");
  await expect(page.getByText(/tối đa 31 ngày/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Tải CSV" })).toHaveCount(0);
  const hidden = await page.request.get("/api/v1/public/stations/ST002/hourly");
  expect(hidden.status()).toBe(404);
});

test("tiếng Anh: trang và nút đổi ngôn ngữ", async ({ page }) => {
  await page.goto("/data?station=ST001");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Download data and API" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download CSV" })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "VI", exact: true }).click();
});
