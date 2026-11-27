# Hạ tầng Docker

Toàn bộ hệ thống chạy bằng Docker Compose trên một VPS (tham chiếu 2 vCPU / 4 GB RAM / 80 GB SSD). Thiết kế: backend_design §17, database_design §12 (tài liệu nội bộ).

## Thành phần

| Service | Image | Vai trò | Cổng | RAM tối đa |
|---|---|---|---|---|
| `db` | `timescale/timescaledb-ha:pg16` | PostgreSQL 16 + TimescaleDB + PostGIS | Không mở ra ngoài | 2 GB |
| `api` | build `backend/Dockerfile` | FastAPI, chạy cả job nền (`APP_ROLE=all`) | Chỉ trong mạng Docker | 1 GB |
| `nginx` | build `docker/nginx/Dockerfile` (frontend build sẵn bên trong) | HTTPS, file tĩnh, chuyển `/api` và SSE tới `api` | 80, 443 | 256 MB |
| `certbot` | `certbot/certbot:v5.8.0` | Chứng chỉ tự ký tạm, rồi cấp và gia hạn Let's Encrypt | — | — |
| `xiaozhi-bridge` | build `xiaozhi-bridge/` | Cầu nối Xiaozhi, chỉ chạy với `--profile xiaozhi` | Chỉ kết nối ra ngoài | 256 MB |

| File | Nội dung |
|---|---|
| `docker-compose.yml` | Môi trường chạy thật |
| `docker-compose.dev.yml` | Dev: `db` + `api` tự nạp lại code + frontend qua Nginx, mở cổng trên `127.0.0.1` |
| `.env.example` | Mọi biến cấu hình; chép thành `.env` |
| `db/100_aqi_roles.sh` | Khởi tạo DB một lần: PostGIS, vai trò `aqi_migrator` và `aqi_app` |
| `nginx/nginx.conf`, `nginx/default.conf` | Cấu hình cấp main (có `events`) và các server |
| `nginx/start.sh`, `certbot/run.sh` | Nginx tự nạp lại khi chứng chỉ đổi; Certbot tạo, cấp, gia hạn chứng chỉ |
| `backup.sh` | Sao lưu DB, giữ 7 bản |

Volume: `pg_data` (dữ liệu DB), `certs`, `certbot_conf`, `certbot_www`. Thư mục trên host: `models/xgb/` (model, chỉ đọc), `backups/`.

## Biến `.env`

Mọi bí mật chỉ nằm trong `docker/.env` (và `backend/.env` khi chạy backend ngoài Docker); cả hai bị gitignore, `.env.example` chỉ có tên biến.

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `DB_SUPERUSER_PASSWORD`, `DB_MIGRATOR_PASSWORD`, `DB_APP_PASSWORD` | Có | Mật khẩu `postgres`, `aqi_migrator` (migration), `aqi_app` (ứng dụng) |
| `JWT_SECRET` | Có | Ký access token và dẫn xuất khóa refresh (HKDF); đổi giá trị thì mọi phiên đăng nhập mất hiệu lực |
| `GATEWAY_SECRETS` | Có | Khóa Gateway gửi telemetry, nhiều khóa cách nhau bằng dấu phẩy khi xoay khóa; khớp `firmware/*/include/secrets.h` |
| `PROVISION_KEY` | Có | Khóa cổng cấu hình Gateway/node (`/provision/*`); firmware gửi qua body hoặc header `X-Provision-Key`, không qua URL |
| `GATEWAY_KEY_MASTER` | Nên có | Khóa gốc (≥ 32 byte, `openssl rand -hex 32`) sinh khóa riêng từng Gateway. Để trống thì mọi Gateway dùng `GATEWAY_SECRETS` như cũ. Đổi giá trị này làm mọi khóa riêng đã cấp mất hiệu lực (phải bấm "Cấp lại khóa" từng Gateway) |
| `TLS_SELF_SIGNED_SAN` | Không | SAN thêm cho chứng chỉ tự ký khi demo LAN, vd `IP:192.168.1.10,DNS:192.168.1.10` (firmware chỉ so mục `DNS:`) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Khi tạo admin | Chỉ `scripts.create_admin` đọc; mật khẩu ≥ 10 ký tự |
| `DOMAIN`, `LETSENCRYPT_EMAIL`, `PUBLIC_BASE_URL` | VPS | Chứng chỉ Let's Encrypt và địa chỉ công khai; để trống `DOMAIN` khi demo LAN |
| `ASSISTANT_TOKEN` | Không | Token của `xiaozhi-bridge` cho `/api/v1/assistant`; trống = tắt API trợ lý |
| `WEATHER_ENABLED`, `WEATHER_CACHE_TTL_S` | Không | Thẻ thời tiết lấy từ Open-Meteo (không cần key, máy chủ phải ra được Internet); `false` = ẩn thẻ (503 `WEATHER_DISABLED`) |
| `DEFAULT_LANGUAGE` | Không | `vi`/`en` khi request không gửi `Accept-Language` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Không | Gửi cảnh báo qua Telegram; thiếu một trong hai thì kênh tắt (tin ghi `skipped`). Bật/tắt và mức gửi chỉnh ở Admin → Cấu hình, nút "Gửi tin thử" kiểm tra token |
| `ASSISTANT_RATE_LIMIT_PER_MIN` | Không | Số lệnh gọi API trợ lý mỗi phút cho token (mặc định 60; vượt → `RATE_LIMITED`) |
| `MCP_ENDPOINT` | Khi bật Xiaozhi | URL WebSocket kèm token của console Xiaozhi |
| `API_PORT`, `FRONTEND_PORT`, `HTTPS_PORT` | Không | Đổi cổng khi cổng mặc định đã bận |

Chỉ dùng cho môi trường test (không đặt ở production): `PUBLIC_RATE_LIMIT_PER_MIN`, `LOGIN_RATE_LIMIT_PER_MIN`, `REFRESH_RATE_LIMIT_PER_MIN` (mặc định 120, 10 và 30 request/phút/IP), `SCHEDULER_ENABLED=false`, `E2E_ADMIN_PASSWORD`, `ALLOW_TEST_DB_WIPE`.

## Model dự báo

- Mỗi phiên bản là một thư mục con của `models/xgb/` trên host (ví dụ `models/xgb/v1-no_fill/`: 24 file `xgb_AQI_h*.json` + 24 `.meta.json` + `MANIFEST.sha256`), mount chỉ đọc vào `/models/xgb` của `api`. File model không nằm trong git.
- Tạo bundle từ kết quả train: `cd backend && python3 -m scripts.prepare_model_bundle --name v1-no_fill` (chép đúng 48 file, ghi `MANIFEST.sha256`, đối chiếu `docker/models/v1-no_fill.sha256` đã commit; sai checksum thì dừng). Không ghi đè thư mục đã có, phiên bản mới dùng tên mới.
- Backend quét `MODEL_DIR` khi khởi động; bản hợp lệ duy nhất được tự kích hoạt. Thêm phiên bản khi đang chạy: trang Admin **AI / Dự báo** → "Quét model" → "Kích hoạt" (chỉ tài khoản admin; ghi nhật ký thao tác).

## Chạy lần đầu trên VPS

```bash
curl -fsSL https://get.docker.com | sh                       # Docker + Compose plugin
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
git clone <repo> /opt/aqi && cd /opt/aqi

cp docker/.env.example docker/.env && chmod 600 docker/.env
for k in DB_SUPERUSER_PASSWORD DB_MIGRATOR_PASSWORD DB_APP_PASSWORD JWT_SECRET ASSISTANT_TOKEN; do
  sed -i "s/^$k=.*/$k=$(openssl rand -hex 24)/" docker/.env
done
nano docker/.env                            # điền DOMAIN, LETSENCRYPT_EMAIL, PUBLIC_BASE_URL

# Model: mỗi phiên bản một thư mục, không ghi đè (backend_design 8.1). Script chép đúng 24 model + 24 metadata,
# ghi MANIFEST.sha256 và đối chiếu docker/models/<tên>.sha256 (đã commit). File model không nằm trong git:
# chép ml/ml_xgb/models/ (hoặc thư mục models/xgb/) sang máy chủ trước.
(cd backend && python3 -m scripts.prepare_model_bundle --name v1-no_fill)

cd docker
docker compose up -d db                                       # lần đầu tự chạy db/100_aqi_roles.sh
docker compose run --rm migrate                              # tạo bảng (chỉ service migrate có MIGRATION_DATABASE_URL)
set -a && . ./.env && set +a                                 # nạp ADMIN_USERNAME/ADMIN_PASSWORD vào shell
docker compose run --rm -e ADMIN_USERNAME -e ADMIN_PASSWORD api python -m scripts.create_admin
docker compose up -d --build
docker compose run --rm nginx nginx -t                        # kiểm tra cấu hình Nginx
```

- `create_admin` không in mật khẩu, tài khoản đã có thì không đổi gì (chạy lại an toàn). Có thể xóa `ADMIN_PASSWORD` khỏi `.env` sau khi tạo.
- DNS của `DOMAIN` phải trỏ về VPS trước khi chạy. Certbot tự thử lại mỗi 5 phút đến khi xin được chứng chỉ, trong lúc đó Nginx dùng chứng chỉ tự ký.
- Demo trong mạng LAN không có domain: để `DOMAIN` trống, hệ thống dùng chứng chỉ tự ký có SAN `DNS:aqi.local` cộng `TLS_SELF_SIGNED_SAN` (vd `IP:192.168.1.10,DNS:192.168.1.10`, đúng địa chỉ firmware gọi; firmware chỉ so tên với mục `DNS:` nên gọi bằng IP thì cần cả mục `DNS:<ip>`). Firmware kiểm chứng chỉ: chép nội dung `fullchain.pem` (`docker compose exec certbot cat /certs/fullchain.pem`) vào `SERVER_CA_PEM` của `secrets.h`; có domain thì dùng ISRG Root X1 của Let's Encrypt. Đổi SAN thì xóa `/certs/fullchain.pem` trong volume `certs` rồi khởi động lại `certbot`.
- `api` chỉ dùng tài khoản `aqi_app`; tài khoản `aqi_migrator` chỉ có trong service `migrate` (chạy `alembic upgrade head` một lần rồi thoát, `api` chờ nó xong mới khởi động).
- Firmware gửi tới địa chỉ đã nạp sẵn; mở Serial Monitor (115200 baud) lúc Gateway khởi động, xem dòng `API Server`.

## Cập nhật phiên bản mới

```bash
cd /opt/aqi && git pull
cd docker
docker compose up -d --build && docker image prune -f        # service migrate tự chạy migration trước api
```

Sửa cấu hình Nginx thì không cần build lại: `docker compose exec nginx nginx -t && docker compose exec nginx nginx -s reload`.

## Dev trên máy cá nhân

```bash
# Chỉ chép nếu chưa có .env; điền mật khẩu và secret trước khi chạy.
cp -n docker/.env.example docker/.env
# Có thể thêm API_PORT=8001 nếu cổng 8000 đã bận.
cd docker
docker compose -f docker-compose.dev.yml up -d --wait db
docker compose -f docker-compose.dev.yml build api
docker compose -f docker-compose.dev.yml run --rm migrate
docker compose -f docker-compose.dev.yml up -d --build --wait api frontend
```

Dự báo XGBoost trên dữ liệu mock (chỉ dev): `docker compose -f docker-compose.dev.yml --profile mock up -d mock-feed`. Service này nạp 120 giờ gần nhất vào trạm mô phỏng ST002 (đổi bằng `MOCK_STATION`) từ `ml/data/dataset.csv` (giờ `h` lấy số liệu cùng ngày-giờ ở năm gần nhất có trong file), mỗi giờ nạp thêm giờ mới rồi chạy dự báo ngay. Chạy một lần không cần service: `python -m scripts.mock_hourly_feed --station ST002 --csv ../ml/data/dataset.csv`.

Frontend ở `http://localhost:5173` (đổi bằng `FRONTEND_PORT`), Nginx chuyển `/api/` tới backend trong mạng Docker. Backend mặc định ở `http://localhost:8000` (có `/api/docs`); máy hiện tại dùng `API_PORT=8001` nên truy cập `http://localhost:8001/api/docs`. DB ở `127.0.0.1:5432`.

Đăng nhập Admin: refresh token nằm trong cookie `Secure`. Trình duyệt chỉ coi `http://localhost` và `http://127.0.0.1` là ngữ cảnh an toàn nên dev trên chính máy đó vẫn đăng nhập được qua HTTP; mở từ máy khác trong LAN (`http://<IP>:5173`) thì cookie bị bỏ và phiên mất sau mỗi lần tải lại — khi đó dùng stack `docker-compose.yml` (HTTPS, chứng chỉ tự ký) hoặc SSH tunnel tới `localhost`. Tạo tài khoản admin dev: `docker compose -f docker-compose.dev.yml run --rm -e ADMIN_USERNAME -e ADMIN_PASSWORD api python -m scripts.create_admin` (sau khi `set -a && . ./.env && set +a`).

Khi sửa frontend, chạy lại `docker compose -f docker-compose.dev.yml up -d --build frontend`. Muốn dùng Vite tự cập nhật khi sửa code, dừng service frontend rồi chạy `npm ci && npm run dev` trong `frontend/`; proxy Vite mặc định tới `http://127.0.0.1:8001`, đổi bằng `VITE_BACKEND_URL` nếu cần.

## Vận hành hằng ngày

- **Người dùng** (Admin → Người dùng, chỉ admin): thêm/sửa vai trò, khóa tài khoản (mọi phiên bị thu hồi ngay), đặt lại mật khẩu (≥ 10 ký tự), xem và thu hồi từng phiên. Không tự khóa hay xóa được chính mình và admin cuối cùng.
- **Cấu hình** (Admin → Cấu hình, chỉ admin): các thông số trong bảng `app_settings` (trạm mặc định, ngưỡng mất kết nối, chất lượng dữ liệu, giới hạn, Telegram, ngưỡng ổ đĩa). Có hiệu lực trong ≤ 30 giây, mỗi lần lưu ghi vào nhật ký thao tác. Phần dự báo chỉ xem.
- **Dữ liệu** (Admin → Dữ liệu): heatmap độ phủ, xuất CSV thô/theo giờ. Người dùng ngoài tải số liệu theo giờ ở trang công khai `/data` (API `/api/v1/public/stations/{mã}/hourly`, tối đa 31 ngày/lần).

## Khóa thiết bị và xoay khóa

1. Đặt `GATEWAY_KEY_MASTER` trong `.env` (`openssl rand -hex 32`), `docker compose up -d api`.
2. Nạp firmware mới cho Gateway (có `SERVER_CA_PEM`, xem `firmware/README.md`).
   - Gateway đăng ký mới: gửi mã nhận khóa lúc đăng ký, Admin duyệt là Gateway tự nhận khóa ở lần gửi kế tiếp.
   - Gateway đã đăng ký trước đó: Admin mở trang chi tiết Gateway → **Cấp khóa** → trong 30 phút Gateway gửi heartbeat/telemetry là nhận khóa. Thẻ "Khóa thiết bị" hiện từng bước (đã nhận mã, đã giao khóa, đang dùng khóa riêng, bộ đếm).
3. Khi mọi Gateway đã "Đang dùng khóa riêng", xoay `GATEWAY_SECRETS` và `PROVISION_KEY`: thêm giá trị mới vào đầu `GATEWAY_SECRETS` (cách nhau dấu phẩy), nạp lại `secrets.h` cho thiết bị cần đăng ký sau này, rồi bỏ giá trị cũ. `PROVISION_KEY` chỉ dùng lúc đăng ký thiết bị nên đổi bất cứ lúc nào (sửa `.env` và `secrets.h` của bản firmware dùng để đăng ký).
4. Nghi lộ khóa của một Gateway: **Cấp lại khóa** (khóa cũ hết hiệu lực ngay, Gateway nhận `KEY_ROTATED` và tự lấy khóa mới bằng mã nhận khóa).
5. Đổi `GATEWAY_KEY_MASTER` làm mọi khóa riêng mất hiệu lực: phải bấm **Cấp lại khóa** cho từng Gateway.

## HTTPS

- `certbot` tạo chứng chỉ tự ký vào volume `certs` nếu chưa có. Nginx chỉ khởi động sau bước này (healthcheck), nên không bao giờ thiếu chứng chỉ.
- Có `DOMAIN`: xin chứng chỉ Let's Encrypt qua webroot (`/.well-known/acme-challenge/` ở cổng 80), gia hạn mỗi 12 giờ. Deploy hook chép chứng chỉ sang `certs`.
- `nginx/start.sh` kiểm tra file chứng chỉ mỗi phút, file đổi thì `nginx -s reload`.
- Thử gia hạn: `docker compose exec certbot certbot renew --dry-run --webroot -w /var/www/certbot`.

## Sao lưu và khôi phục

```bash
sh docker/backup.sh                         # tạo backups/aqi-YYYYMMDD-HHMM.dump, giữ 7 bản
# cron hằng ngày: 30 2 * * * sh /opt/aqi/docker/backup.sh >> /var/log/aqi-backup.log 2>&1
```

`pg_dump` in cảnh báo "circular foreign-key constraints … continuous_agg". Đây là cảnh báo bình thường với bảng nội bộ của TimescaleDB, bản dump vẫn khôi phục được.

Khôi phục vào DB trống. Volume mới tự chạy `100_aqi_roles.sh` nên đã có extension và vai trò:

```bash
cd docker
docker compose stop api
docker compose exec -T db psql -U postgres -d aqi -c "SELECT timescaledb_pre_restore();"
docker compose exec -T db pg_restore -U postgres -d aqi < ../backups/<file>.dump   # giữ chủ bảng aqi_migrator và quyền của aqi_app
docker compose exec -T db psql -U postgres -d aqi -c "SELECT timescaledb_post_restore();"
docker compose start api
```

## Chạy test an toàn

Test backend **xóa sạch** DB mà nó trỏ tới, nên luôn dùng DB riêng `aqi_test` (cùng container `db` dev), không bao giờ dùng `aqi` đang nhận telemetry. Conftest từ chối DB không có hậu tố `_test` (trừ CI với `ALLOW_TEST_DB_WIPE=1`).

Tạo `aqi_test` một lần (cùng vai trò và quyền như `db/100_aqi_roles.sh`):

```bash
cd docker && docker compose -f docker-compose.dev.yml exec -T db psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE DATABASE aqi_test OWNER aqi_migrator;
\c aqi_test
CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS postgis;
ALTER SCHEMA public OWNER TO aqi_migrator;
GRANT USAGE ON SCHEMA public TO aqi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE aqi_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aqi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE aqi_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO aqi_app;
SQL
```

```bash
# Backend: unit + integration + schema + golden (tự tạo/xóa dữ liệu trong aqi_test)
cd backend && set -a && . ../docker/.env && set +a
export DATABASE_URL=postgresql+psycopg://aqi_app:$DB_APP_PASSWORD@localhost:5432/aqi_test
export MIGRATION_DATABASE_URL=postgresql+psycopg://aqi_migrator:$DB_MIGRATOR_PASSWORD@localhost:5432/aqi_test
.venv/bin/pytest -q && .venv/bin/ruff check . && .venv/bin/ruff format --check .

# Frontend unit (máy không có Node thì chạy trong container cùng bản Node với image build)
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/frontend:/app" -w /app node:22-bookworm-slim \
  sh -c "npm ci && npm run build && npm run test -- --run"
```

E2E (Playwright) chạy trên backend test riêng ở cổng 8011, không trỏ vào backend dev:

```bash
# 1. Seed aqi_test (chỉ chấp nhận DB *_test) rồi chạy backend test; giá trị dưới đây chỉ dùng cho test
cd backend && export PYTHONPATH=.:../ml/ml_xgb MODEL_DIR=../models/xgb SCHEDULER_ENABLED=false \
  GATEWAY_SECRETS=TEST_ONLY_E2E_GATEWAY_KEY PUBLIC_RATE_LIMIT_PER_MIN=100000 LOGIN_RATE_LIMIT_PER_MIN=100000 \
  REFRESH_RATE_LIMIT_PER_MIN=100000 GATEWAY_KEY_MASTER=TEST_ONLY_GATEWAY_KEY_MASTER_0123456789abcdef WEATHER_ENABLED=false \
  E2E_ADMIN_PASSWORD=<mật khẩu test> JWT_SECRET=<chuỗi test ≥ 32 ký tự>   # cùng DATABASE_URL aqi_test như trên
python -m scripts.e2e_seed && uvicorn app.main:app --host 127.0.0.1 --port 8011
# 2. Ở terminal khác
docker run --rm --network host -u "$(id -u):$(id -g)" -e HOME=/tmp -e VITE_BACKEND_URL=http://127.0.0.1:8011 \
  -e E2E_HAS_MODEL=1 -e E2E_GATEWAY_SECRET=TEST_ONLY_E2E_GATEWAY_KEY -e E2E_ADMIN_PASSWORD=<mật khẩu test> \
  -v "$PWD/frontend:/app" -w /app mcr.microsoft.com/playwright:v1.64.1-noble sh -c "npm run build && npm run test:e2e"
```

Chạy pytest backend sau E2E sẽ xóa dữ liệu seed: chạy lại `scripts.e2e_seed` trước lần E2E tiếp theo. `E2E_HAS_MODEL=0` khi không có bundle model (như CI).

## Lệnh thường dùng

| Việc | Lệnh (trong `docker/`) |
|---|---|
| Trạng thái, sức khỏe | `docker compose ps` |
| Log | `docker compose logs -f api` (thay `api` bằng service khác) |
| Vào DB | `docker compose exec db psql -U postgres -d aqi` |
| Bật Xiaozhi | `docker compose --profile xiaozhi up -d` |
| Dừng tất cả | `docker compose down` (giữ dữ liệu; **không** thêm `-v`) |
