# Báo cáo nghiệm thu — M2, M3, M4 + API Admin, frontend công khai và trang quản trị

Ngày: 29/10/2026. Phạm vi: dữ liệu giờ và API công khai (M2), dự báo (M3), đăng nhập/phiên/audit và quản trị thiết bị (M4), API Admin cho model, dự báo, nhật ký telemetry, hệ thống, tổng quan; trang công khai chuyển sang `/api/v1/public/*` + SSE; khu quản trị `/admin`.

Môi trường kiểm chứng: máy dev (Ubuntu), PostgreSQL 16 + TimescaleDB + PostGIS trong container `db` của `docker-compose.dev.yml`, DB riêng `aqi_test` (test xóa dữ liệu DB này). Backend E2E: uvicorn cổng 8011 trên `aqi_test`, dữ liệu do `scripts.e2e_seed` tạo, có bundle model `v1-no_fill`. Node 22 và Playwright 1.64.1 chạy trong container (máy không cài Node). Cách chạy lại: `docker/README.md` → "Chạy test an toàn".

## Kết quả

| # | Kiểm chứng | Kết quả |
|---|---|---|
| 1 | Backend: toàn bộ pytest trên `aqi_test` (unit, integration, schema, golden qua DB) | **517 passed** |
| 1 | `ruff check .` / `ruff format --check .` | Sạch / còn 2 file chưa format có từ trước (`migrations/versions/0004_ccs811_range.py`, `tests/schema/test_migrations.py`) |
| 1 | `xiaozhi-bridge` unittest (+ contract test bridge ↔ API trợ lý nằm trong pytest backend) | 11 test OK (1 skip có sẵn) |
| 2 | Telemetry từ Gateway lạ → chờ duyệt → duyệt Gateway + node có tọa độ → trạm lên `/map` | Đạt (Playwright A3, backend test `test_a3_…`) |
| 2 | Giờ đóng trong `hour_pipeline` → `/public/stations/{code}/series?resolution=hour`; dữ liệu muộn → `revision`; trạm mô phỏng 73+ giờ → `/forecast` `ok` 24 mốc | Đạt (integration test B2–C5; `e2e_seed` + API: ST003 `ok`, 24 mốc) |
| 2 | SSE qua proxy | Đạt: `/stream/public` qua Nginx dev (`text/event-stream`, nhận `ready` ngay, không bị buffer); qua proxy `vite preview` trong Playwright (số AQI tức thời đổi tại chỗ khi POST telemetry) |
| 3 | `create_admin` → đăng nhập → accuracy → chạy dự báo ngay | Đạt trên `aqi_test`: tạo mới (mã 0), chạy lại không đổi gì (0), mật khẩu < 10 ký tự bị từ chối (1); đăng nhập vai trò `admin`; `/admin/forecast/accuracy` 200; `/admin/forecast/run` → ST003 `ok`, ST001 `insufficient_history`, ST002 `no_data` |
| 4 | Frontend: `tsc -b`, `npm run build` | Đạt |
| 4 | Vitest | **75/75** (12 file; chạy 2 lần liên tiếp) |
| 4 | Playwright trên backend thật, desktop 1366 + mobile 390 | **28 passed, 2 skipped có chủ đích** (khóa tài khoản và A3 tạo dữ liệu mới chỉ chạy ở desktop) |
| 4 | Ảnh chụp 1366 / 768 / 390 px | Trang công khai và 10 trang Admin không tràn ngang (`scrollWidth − clientWidth = 0`) |
| 4 | Bàn phím, focus, reduced motion | Đạt (Playwright `motion.spec.ts`) |
| 4 | Public → Admin → public không đổi CSS; public không gọi `/api/v1/dev/*` | Đạt (Playwright) |
| 4 | Bundle không chứa bí mật | Đạt: `dist/` chỉ có chữ "secret" trong nhãn giao diện; `VITE_*` chỉ là URL backend/tile bản đồ |
| 5 | Git: Author = Committer = chủ dự án, không có attribution AI | Đạt (kiểm tra `git log` các commit của plan) |

## Khác biệt so với thiết kế

- Migration đánh số tiếp theo thứ tự thực tế: `0006_hourly`, `0007_settings_seed`, `0008_forecast` (`0005` đã dùng cho API trợ lý).
- Đường ống giờ: bước 2 (cảnh báo) và 5 (cảnh báo dự báo) để trống tới M5 (`alerts_done_at`, `forecast_alerts_done_at` = NULL); bước 3, 4 chỉ phụ thuộc bước 1.
- Chưa phát sự kiện SSE `station_status` (cần job `device_status` của M5); trang công khai làm mới trạng thái bằng REST.
- Đăng nhập, phiên và API Admin được làm sớm (M4) vì khu quản trị cần; chưa có quản lý người dùng qua API/UI, `/admin/settings`, heatmap/xuất CSV, giao diện trạm mô phỏng.
- Hợp đồng API trợ lý đổi có chủ đích: `current` trả AQI giờ (`aqi_kind: "hourly"`, `aqi_hour_end`) kèm `aqi_instant`; `aqi: null` khi chưa có AQI giờ (không thay bằng AQI tức thời); `get_forecast` đọc dự báo đã lưu (`status`, `age_hours`, `issue_kind`, `message_vi`) thay cho `unavailable` cố định.
- Giới hạn tần suất công khai/đăng nhập cấu hình được qua `PUBLIC_RATE_LIMIT_PER_MIN`, `LOGIN_RATE_LIMIT_PER_MIN` (mặc định giữ 120 và 10 request/phút/IP; chỉ nâng khi chạy E2E).
- Test schema CCS811 dùng mẫu `now() − 30 ngày` để không phụ thuộc ngày chạy (migration không đổi).

## Chưa kiểm chứng được (không tính là đạt)

- Compose test tách hẳn volume/cổng: E2E dùng DB `aqi_test` trong container `db` dev + uvicorn cổng 8011, không dựng stack Compose thứ hai. DB `aqi` đang nhận telemetry không bị đụng tới.
- CI GitHub Actions (`backend.yml`, `frontend.yml`) mới kiểm tra trên máy, chưa chạy trên GitHub. CI không có bundle model nên E2E chạy với `E2E_HAS_MODEL=0`.
- Lighthouse / trace hiệu năng chưa đo.
- Thẻ thời tiết với `WEATHER_API_KEY` thật, Xiaozhi thật, Let's Encrypt trên VPS: chưa chạy (cần credential/môi trường thật).
- ESP32 chưa được nạp firmware với khóa Gateway mới (sau SEC1) nên chưa có telemetry thật qua hệ thống mới.

## Việc còn mở

- **P1b** (quy ước giờ của dữ liệu train cũ) chưa chốt; dự báo đang ghi `input_convention = 'end_label_provisional'`.
- FK chưa có index: `measurements.gateway_id`, `forecast_inputs.model_id`, `forecast_accuracy_daily.model_id`, `forecast_runs.triggered_by`, `ml_models.activated_by`.
- 2 file chưa `ruff format` (nêu ở trên) giữ nguyên để không lẫn thay đổi định dạng vào commit chức năng; vì vậy bước Lint của `backend.yml` (`ruff format --check .`) sẽ báo lỗi trên GitHub cho tới khi chủ dự án cho phép format hai file này.
- M5 (cảnh báo, Telegram, `device_status`, `station_status`) chưa làm.
