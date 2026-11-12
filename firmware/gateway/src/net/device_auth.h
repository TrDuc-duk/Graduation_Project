#pragma once
#include <Arduino.h>
#include <stdint.h>

// =============================================================================
//  DEVICE AUTH — khóa riêng của Gateway (backend: app/modules/devices/keys.py)
//
//  1. Lần đầu khởi động: tự sinh mã nhận khóa (claim token, 32 byte ngẫu nhiên) và lưu NVS.
//  2. Chưa có khóa: gửi secret chung + claim_token; server trả `device_key` khi Admin đã duyệt/cấp khóa.
//  3. Có khóa: không gửi secret, ký request bằng HMAC-SHA256 kèm bộ đếm tăng dần (chống phát lại).
//  4. Server báo KEY_ROTATED/NO_DEVICE_KEY: bỏ khóa, lần sau lấy khóa mới bằng claim token.
//  Khóa và claim nằm trong namespace "gw_config", nên factory reset xóa luôn.
// =============================================================================

/** Đọc claim/khóa/bộ đếm từ NVS; sinh claim nếu chưa có. Gọi một lần trong setup(), trước provisioning. */
void auth_init();

/** Mã nhận khóa (64 ký tự hex). Gửi lúc đăng ký Gateway và kèm request dùng secret chung. */
const char* auth_claim();

/** Đã có khóa riêng chưa (có thì phải ký mọi request). */
bool auth_hasKey();

/** Phiên bản khóa đang dùng (gửi ở header X-Key-Version). */
uint32_t auth_keyVersion();

/** Bộ đếm kế tiếp cho một request; NVS giữ mốc đã dành trước theo khối 100 nên mất điện không lùi bộ đếm. */
uint64_t auth_nextCounter();

/** Chữ ký hex của request: HMAC-SHA256(khóa, "gateway_id\ncounter\nsha256_hex(body)"). out cần ≥ 65 byte. */
bool auth_sign(const char* gatewayId, uint64_t counter, const String& body, char* out);

/** Xử lý response: lưu khóa mới (`device_key`), bỏ khóa khi bị đổi, nhảy bộ đếm khi bị báo phát lại. */
void auth_handleResponse(int httpCode, const String& response);
