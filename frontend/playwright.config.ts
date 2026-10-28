import { defineConfig, devices } from "@playwright/test";

// E2E trên bản build (`vite preview`) trỏ tới backend TEST riêng (DB aqi_test) qua VITE_BACKEND_URL;
// không bao giờ trỏ tới backend dev đang nhận telemetry thật. Chạy tuần tự vì các spec dùng chung một DB.
const port = 4173;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure", locale: "vi-VN", timezoneId: "Asia/Ho_Chi_Minh" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `npx vite preview --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
