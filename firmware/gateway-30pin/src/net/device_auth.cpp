#include "device_auth.h"
#include <ArduinoJson.h>
#include <Preferences.h>
#include <esp_random.h>
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>
#include "common/debug.h"

static Preferences prefs;
static const char* NVS_NAMESPACE = "gw_config";  // cùng namespace với cấu hình: factory reset xóa luôn
static const uint64_t COUNTER_BLOCK = 100;

static char     s_claim[65] = "";
static uint8_t  s_key[32];
static bool     s_hasKey = false;
static uint32_t s_keyVersion = 0;
static uint64_t s_counter = 0;   // bộ đếm đã dùng gần nhất
static uint64_t s_reserved = 0;  // mốc đã ghi NVS: mọi giá trị < mốc coi như đã dùng

static void toHex(const uint8_t* data, size_t len, char* out) {
    static const char* HEX_CHARS = "0123456789abcdef";
    for (size_t i = 0; i < len; i++) {
        out[2 * i] = HEX_CHARS[data[i] >> 4];
        out[2 * i + 1] = HEX_CHARS[data[i] & 0x0F];
    }
    out[2 * len] = '\0';
}

static bool fromHex(const char* hex, uint8_t* out, size_t len) {
    if (!hex || strlen(hex) != 2 * len) return false;
    for (size_t i = 0; i < len; i++) {
        char pair[3] = {hex[2 * i], hex[2 * i + 1], '\0'};
        char* end = nullptr;
        long v = strtol(pair, &end, 16);
        if (end != pair + 2) return false;
        out[i] = (uint8_t)v;
    }
    return true;
}

/** Ghi mốc bộ đếm mới (counter + 100) trước khi dùng các giá trị trong khối. */
static void reserveCounterBlock() {
    s_reserved = s_counter + COUNTER_BLOCK;
    prefs.begin(NVS_NAMESPACE, false);
    prefs.putULong64("ctr_hi", s_reserved);
    prefs.end();
}

static void saveKey(const char* keyHex, uint32_t version) {
    prefs.begin(NVS_NAMESPACE, false);
    prefs.putString("dev_key", keyHex);
    prefs.putUInt("key_ver", version);
    prefs.end();
}

static void clearKey() {
    s_hasKey = false;
    s_keyVersion = 0;
    memset(s_key, 0, sizeof(s_key));
    prefs.begin(NVS_NAMESPACE, false);
    prefs.remove("dev_key");
    prefs.remove("key_ver");
    prefs.end();
}

void auth_init() {
    prefs.begin(NVS_NAMESPACE, false);
    String claim = prefs.getString("claim", "");
    if (claim.length() != 64) {
        uint8_t raw[32];
        esp_fill_random(raw, sizeof(raw));  // RNG phần cứng (đủ an toàn khi WiFi/BT bật)
        toHex(raw, sizeof(raw), s_claim);
        prefs.putString("claim", s_claim);
    } else {
        strncpy(s_claim, claim.c_str(), sizeof(s_claim) - 1);
    }
    String keyHex = prefs.getString("dev_key", "");
    s_keyVersion = prefs.getUInt("key_ver", 0);
    s_counter = prefs.getULong64("ctr_hi", 0);  // khởi động lại: nhảy qua cả khối đã dành trước
    prefs.end();

    s_hasKey = s_keyVersion > 0 && fromHex(keyHex.c_str(), s_key, sizeof(s_key));
    reserveCounterBlock();
    LOG_INFO("AUTH", "Khóa riêng: %s", s_hasKey ? "đã có" : "chưa có (dùng secret chung + mã nhận khóa)");
}

const char* auth_claim() { return s_claim; }

bool auth_hasKey() { return s_hasKey; }

uint32_t auth_keyVersion() { return s_keyVersion; }

uint64_t auth_nextCounter() {
    s_counter++;
    if (s_counter >= s_reserved) reserveCounterBlock();
    return s_counter;
}

bool auth_sign(const char* gatewayId, uint64_t counter, const String& body, char* out) {
    if (!s_hasKey) return false;
    uint8_t digest[32];
    char digestHex[65];
    mbedtls_sha256((const unsigned char*)body.c_str(), body.length(), digest, 0);
    toHex(digest, sizeof(digest), digestHex);

    char message[128];
    int n = snprintf(message, sizeof(message), "%s\n%llu\n%s", gatewayId, (unsigned long long)counter, digestHex);
    if (n <= 0 || n >= (int)sizeof(message)) return false;

    uint8_t mac[32];
    const mbedtls_md_info_t* info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (mbedtls_md_hmac(info, s_key, sizeof(s_key), (const unsigned char*)message, n, mac) != 0) return false;
    toHex(mac, sizeof(mac), out);
    return true;
}

void auth_handleResponse(int httpCode, const String& response) {
    if (httpCode != 200 && httpCode != 401) return;
    JsonDocument doc;
    if (deserializeJson(doc, response)) return;

    if (httpCode == 200) {
        const char* keyHex = doc["device_key"] | (const char*)nullptr;
        uint32_t version = doc["key_version"] | 0;
        uint8_t key[32];
        if (keyHex && version > 0 && fromHex(keyHex, key, sizeof(key))) {
            memcpy(s_key, key, sizeof(s_key));
            s_keyVersion = version;
            s_hasKey = true;
            saveKey(keyHex, version);
            LOG_INFO("AUTH", "✅ Đã nhận khóa riêng phiên bản %u", (unsigned)version);  // không in khóa
        }
        return;
    }

    const char* code = doc["code"] | "";
    if (strcmp(code, "KEY_ROTATED") == 0 || strcmp(code, "NO_DEVICE_KEY") == 0) {
        LOG_INFO("AUTH", "Server báo %s: bỏ khóa cũ, lần sau lấy khóa mới bằng mã nhận khóa", code);
        clearKey();
    } else if (strcmp(code, "REPLAYED") == 0) {
        s_counter += 10 * COUNTER_BLOCK;  // bộ đếm tụt sau server (vd NVS hỏng): nhảy lên rồi gửi lại
        reserveCounterBlock();
        LOG_MSG("AUTH", "Bộ đếm cũ hơn server: đã nhảy bộ đếm");
    }
}
