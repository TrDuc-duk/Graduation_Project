import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Dev: trình duyệt chỉ gọi /api cùng origin; Vite chuyển tiếp tới backend dev (không truy cập DB trực tiếp).
// `vite preview` (E2E) dùng cùng proxy, trỏ tới backend test bằng VITE_BACKEND_URL.
const backend = process.env.VITE_BACKEND_URL ?? "http://127.0.0.1:8001";
const proxy = { "/api": { target: backend, changeOrigin: true } };

export default defineConfig({
  // Tailwind chỉ xử lý src/admin/admin.css (khu quản trị, nạp lười); trang công khai vẫn là CSS thuần
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": "/src" } },
  server: { host: "127.0.0.1", port: 5173, proxy },
  preview: { host: "127.0.0.1", port: 4173, proxy },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
});
