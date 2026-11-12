# Báo cáo nghiệm thu — hệ thống giám sát chất lượng không khí

Ngày: 13/11/2026. Phạm vi: toàn bộ backend (M1–M7), trang công khai, khu quản trị, firmware, triển khai Docker; bao gồm 9 lỗi review ngày 07/11/2026. Phần AI dự báo dùng model đã train sẵn (`v1-no_fill`), không train lại trong hệ thống.

Môi trường kiểm chứng: máy dev (Ubuntu), PostgreSQL 16 + TimescaleDB + PostGIS trong container `db` của `docker-compose.dev.yml`, DB riêng `aqi_test` (test xóa dữ liệu DB này, DB `aqi` đang nhận số đo không bị đụng tới). Backend E2E: uvicorn cổng 8011 trên `aqi_test`, dữ liệu do `scripts.e2e_seed` tạo, có bundle model. Node 22 và Playwright 1.64.1 chạy trong container (máy không cài Node). Firmware build bằng PlatformIO 6. Cách chạy lại: `docker/README.md` → "Chạy test an toàn".

## Kết quả

| # | Kiểm chứng | Kết quả |
|---|---|---|
| 1 | Backend: toàn bộ pytest trên `aqi_test` (unit, integration, schema, golden qua DB) | **631 passed**, 0 lỗi |
| 1 | `ruff check .` / `ruff format --check .` | Sạch / sạch |
| 1 | Migration `upgrade head → downgrade base → upgrade head` (gồm `0009_alerts`, `0010_fk_indexes`, `0011_gateway_keys`) | Đạt (test schema + bước CI) |
| 1 | `xiaozhi-bridge` unittest (+ test hợp đồng bridge ↔ API trợ lý trong pytest backend) | 12 test OK (1 skip khi thiếu `websockets`) |
| 2 | Frontend: `tsc`, `npm run build` | Đạt |
| 2 | Vitest | **127/127** (18 file) |
| 2 | Playwright trên backend thật, desktop 1366 + mobile 390 | **50 passed, 6 skipped có chủ đích** (thao tác tạo/sửa dữ liệu chỉ chạy ở desktop) |
| 2 | Ảnh chụp 1366 / 1100 / 1024 / 960 / 900 / 830 / 821 / 768 / 390 px, tiếng Việt và tiếng Anh | Không tràn ngang (`scrollWidth − clientWidth = 0`) |
| 2 | Bundle không chứa bí mật | Đạt: đối chiếu 12 giá trị bí mật của `docker/.env` và `backend/.env`, không giá trị nào nằm trong `dist/` |
| 3 | Firmware 5 bản (`gateway`, `gateway-30pin`, `sensor-node`, `sensor-node-30pin`, `sensor-node-30pin-deepsleep`) | `pio run` đều SUCCESS; thiếu `SERVER_CA_PEM` thì build dừng ở `#error` |
| 4 | Git: Author = Committer = chủ dự án, không có attribution AI | Đạt (kiểm tra từng commit bằng `git show --format=fuller`) |

## 9 lỗi review 07/11/2026

| # | Lỗi | Cách sửa | Bằng chứng |
|---|---|---|---|
| R1 | Firmware `setInsecure()` | Cả 5 bản kiểm chứng chỉ bằng `SERVER_CA_PEM`; chứng chỉ tự ký có SAN | build 5 bản; `test_deploy_config.py` (SAN) |
| R2 | Secret chung không gắn với Gateway | Mỗi Gateway một khóa riêng (HKDF từ `GATEWAY_KEY_MASTER`), ký HMAC + bộ đếm; Gateway đã có khóa thì từ chối secret chung | `test_gateway_keys.py` (17), Playwright `admin-gateway-key.spec.ts` |
| R3 | Provision key trên URL và log | Header `X-Provision-Key`; Nginx log không ghi query; uvicorn che khóa | `test_gateway_keys.py`, `test_log_redaction.py` |
| R4 | API giữ tài khoản migrator | Service `migrate` chạy một lần; `api` chỉ có `aqi_app` | `test_deploy_config.py`, `docker compose config` |
| R5 | `/auth/refresh` không giới hạn | 30 lần/phút/IP → 429 `RATE_LIMITED` | `test_auth_api.py` |
| R6 | Lưu cấu hình song song ra ngưỡng sai | Khóa advisory + đọc giá trị từ DB | test hai PATCH song song (bỏ khóa thì test đỏ) |
| R7 | CSV làm tròn PM làm AQI lệch | Cắt bớt PM | test tính lại AQI từ CSV khớp 6 ca sát ngưỡng |
| R8 | `secret` sai kiểu JSON gây 500 | Không phải chuỗi → 401/403 | `test_telemetry_ingest.py`, `test_provisioning.py` |
| R9 | Refresh lỗi không xóa cookie | Response lỗi mang `Set-Cookie` xóa cookie | `test_auth_api.py` |

## Chức năng theo mô-đun

- **M5 cảnh báo:** quy tắc nhiều mức, cảnh báo mở/xác nhận/đóng, Telegram (kênh tắt khi thiếu token), trạng thái thiết bị, dọn dữ liệu; trang Admin Cảnh báo, huy hiệu, thông báo nổi.
- **M6 quản trị:** người dùng (khóa → thu hồi phiên), cấu hình `app_settings`, heatmap độ phủ, xuất CSV thô/theo giờ.
- **M7 Xiaozhi:** 4 hàm chỉ đọc, giới hạn 60 lệnh/phút cho token, Nginx chặn `/api/v1/assistant`, bridge tắt không ảnh hưởng dịch vụ khác.
- **Trang công khai:** Tổng quan, Bản đồ, Lịch sử, API dữ liệu (`/data`); trạm gần bạn (định vị một lần, không lưu tọa độ), xếp hạng trạm, chu kỳ ngày theo giờ, thông báo khi AQI giờ lên mức có hại; song ngữ VI/EN (Admin giữ tiếng Việt).
- **API dữ liệu công khai:** `GET /api/v1/public/stations/{mã}/hourly?from&to&format=json|csv`, chỉ giờ đã chốt, tối đa 31 ngày, cùng định dạng CSV với bản xuất của Admin.
- **Nợ kỹ thuật đã xử lý:** index cho 5 khóa ngoại còn thiếu (test schema khóa danh sách FK cố ý không có index), format 2 file cũ.

## Khác biệt so với thiết kế

- Migration đánh số theo thứ tự làm thực tế (`0005` API trợ lý … `0011` khóa Gateway).
- Lưu cấu hình dùng khóa advisory thay `SELECT … FOR UPDATE` vì khóa đang ở giá trị mặc định chưa có dòng trong DB.
- Bộ đếm chống phát lại cập nhật trong transaction riêng trước ingest (lỗi ingest sau đó thì Gateway gửi lại với bộ đếm mới).
- Dữ liệu cũ ở API trợ lý trả số liệu kèm `stale: true` và câu cảnh báo, không trả lỗi `DATA_STALE`.
- Trang công khai có 4 mục điều hướng (thêm "API dữ liệu" theo quyết định 08/11/2026).

## Chưa kiểm chứng được (không tính là đạt)

- **Phần cứng:** chưa nạp firmware mới lên ESP32. Chưa thử TLS với chứng chỉ thật, chưa thử giao khóa/ký request trên thiết bị. Chứng chỉ LAN `aqi-iot-lan` hiện chỉ có `IP:192.168.0.101`. mbedtls 2.28 của firmware chỉ so mục `DNS:`, nên phải tạo lại chứng chỉ có thêm `DNS:192.168.0.101`.
- Telegram, Xiaozhi (MCP_ENDPOINT), thời tiết (`WEATHER_API_KEY`) với tài khoản thật; Let's Encrypt trên VPS.
- CI GitHub Actions mới kiểm tra trên máy, chưa chạy trên GitHub. CI không có bundle model nên E2E chạy với `E2E_HAS_MODEL=0`.
- Lighthouse / đo hiệu năng.

## Việc cần chủ dự án làm

1. Xoay `PROVISION_KEY` và `GATEWAY_SECRETS`: giá trị `PROVISION_KEY` của `backend/.env` từng bị in ra log phiên làm việc ngày 07/11. Quy trình nằm trong `docker/README.md` → "Khóa thiết bị và xoay khóa".
2. Đặt `GATEWAY_KEY_MASTER` (`openssl rand -hex 32`); demo LAN thì đặt thêm `TLS_SELF_SIGNED_SAN=IP:<ip>,DNS:<ip>`.
3. Điền `SERVER_CA_PEM` vào `secrets.h` của từng bản firmware, nạp lại ESP32, rồi bấm "Cấp khóa" cho các Gateway đã đăng ký.
4. Thử Telegram ("Gửi tin thử" ở Admin → Cấu hình) và Xiaozhi thật.
5. **P1b** (quy ước giờ của dữ liệu train cũ) vẫn chưa chốt; dự báo đang ghi `input_convention = 'end_label_provisional'`.
6. Push lên GitHub khi đã xem lại các commit.
