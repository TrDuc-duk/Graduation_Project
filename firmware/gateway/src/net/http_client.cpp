#include "http_client.h"
#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include "config.h"
#include "common/debug.h"
#include "common/packet.h"
#include "core/nvs_config.h"
#include "net/device_auth.h"
#include "net/tls.h"

// =============================================================================
//  HTTP CLIENT IMPLEMENTATION
//  Serialize BufferedPacket[] → JSON → HTTP POST đến Cloud Server
//
//  Dùng biến runtime từ NVS: cfg_gatewayId, cfg_apiUrl
//
//  JSON format (khớp với gatewayValidation.js + telemetryService.js):
//  {
//    "gateway_id": "GW_001",
//    "data": [
//      {
//        "node_id": "NODE_001",
//        "pm25": 70.0, "pm10": 60.0,
//        "co2": 800, "tvoc": 120,
//        "temperature": 32.5, "humidity": 70,
//        "battery": 92, "rssi": -65
//      }
//    ]
//  }
// =============================================================================

/**
 * POST JSON tới server qua HTTPS đã kiểm chứng chỉ.
 * Có khóa riêng: ký request (header X-Gateway-Id, X-Key-Version, X-Counter, X-Signature), không gửi secret.
 * Chưa có khóa: gửi secret chung + claim_token để server giao khóa khi đã duyệt.
 * Mỗi lần gọi là một request mới (bộ đếm mới), nên gửi lại sau lỗi vẫn hợp lệ.
 */
static int postJson(const char* url, JsonDocument& doc, String& response) {
    bool signedReq = auth_hasKey();
    if (signedReq) {
        doc.remove("secret");
        doc.remove("claim_token");
    } else {
        doc["secret"]      = GATEWAY_SECRET;
        doc["claim_token"] = auth_claim();
    }
    String body;
    serializeJson(doc, body);

    WiFiClientSecure client;
    tls_configure(client);
    HTTPClient http;
    http.begin(client, url);
    http.addHeader("Content-Type", "application/json");
    http.setTimeout(API_TIMEOUT_MS);
    if (signedReq) {
        uint64_t counter = auth_nextCounter();
        char signature[65], counterStr[24], versionStr[12];
        auth_sign(cfg_gatewayId, counter, body, signature);
        snprintf(counterStr, sizeof(counterStr), "%llu", (unsigned long long)counter);
        snprintf(versionStr, sizeof(versionStr), "%u", (unsigned)auth_keyVersion());
        http.addHeader("X-Gateway-Id", cfg_gatewayId);
        http.addHeader("X-Key-Version", versionStr);
        http.addHeader("X-Counter", counterStr);
        http.addHeader("X-Signature", signature);
    }
    int httpCode = http.POST(body);
    response = httpCode > 0 ? http.getString() : String();
    http.end();
    auth_handleResponse(httpCode, response);
    return httpCode;
}

/** Response an toàn để in log: bỏ hẳn nội dung nếu có khóa riêng trong đó. */
static const char* loggable(const String& response) {
    return response.indexOf("device_key") >= 0 ? "(có khóa riêng, không in)" : response.c_str();
}

bool http_sendBatch(const BufferedPacket* packets, uint8_t count) {
    if (count == 0) return true;

    // Tạo JSON document
    // Ước tính kích thước: ~200 bytes/packet + overhead
    JsonDocument doc;

    doc["gateway_id"] = cfg_gatewayId;
    JsonArray dataArray = doc["data"].to<JsonArray>();

    for (uint8_t i = 0; i < count; i++) {
        const SensorPayload* p = &packets[i].payload;
        JsonObject item = dataArray.add<JsonObject>();

        // Node ID format: "NODE_001"
        char nodeIdStr[16];
        snprintf(nodeIdStr, sizeof(nodeIdStr), "NODE_%03d", p->nodeId);
        item["node_id"] = nodeIdStr;
        item["msg_id"]  = p->msgId;    // Server dùng để dedup khi nhiều GW nhận cùng 1 gói

        // Chuyển đổi scaled values → float (÷10)
        // Nếu sensor lỗi (SENSOR_ERROR) → gửi null
        if (p->pm25 != SENSOR_ERROR_U16)
            item["pm25"] = p->pm25 / 10.0f;
        else
            item["pm25"] = (char*)NULL;

        if (p->pm10 != SENSOR_ERROR_U16)
            item["pm10"] = p->pm10 / 10.0f;
        else
            item["pm10"] = (char*)NULL;

        item["co2"]  = p->co2;
        item["tvoc"] = p->tvoc;

        if (p->temperature != SENSOR_ERROR_I16)
            item["temperature"] = p->temperature / 10.0f;
        else
            item["temperature"] = (char*)NULL;

        if (p->humidity != SENSOR_ERROR_U16)
            item["humidity"] = p->humidity / 10.0f;
        else
            item["humidity"] = (char*)NULL;

        item["battery"] = p->battery;
        item["rssi"]    = packets[i].rssi;
    }

    LOG_INFO("HTTP", "Gửi %d gói tin (%s)", count, auth_hasKey() ? "ký bằng khóa riêng" : "secret chung");

    // Gửi HTTP POST với retry (mỗi lần ký lại với bộ đếm mới)
    bool success = false;

    for (int attempt = 1; attempt <= HTTP_RETRY_COUNT; attempt++) {
        String response;
        int httpCode = postJson(cfg_apiUrl, doc, response);

        if (httpCode == 200) {
            LOG_INFO("HTTP", "✅ Gửi OK! Server: %s", loggable(response));
            success = true;
            break;
        } else {
            LOG_INFO("HTTP", "❌ Lỗi %d (lần %d/%d)", httpCode, attempt, HTTP_RETRY_COUNT);
            if (httpCode > 0) {
                LOG_INFO("HTTP", "  Response: %s", loggable(response));
            }

            if (attempt < HTTP_RETRY_COUNT) {
                delay(1000 * attempt);  // Exponential-ish backoff
            }
        }
    }

    if (!success) {
        LOG_INFO("HTTP", "🔴 Gửi THẤT BẠI sau %d lần thử!", HTTP_RETRY_COUNT);
    }

    return success;
}

bool http_sendHeartbeat() {
    // Construct heartbeat URL from base URL
    char heartbeatUrl[192];
    snprintf(heartbeatUrl, sizeof(heartbeatUrl), "%s/api/v1/telemetry/heartbeat", cfg_serverBase);

    // Minimal JSON payload (secret/claim hoặc chữ ký do postJson thêm)
    JsonDocument doc;
    doc["gateway_id"] = cfg_gatewayId;

    LOG_INFO("HTTP", "Heartbeat → %s", heartbeatUrl);

    String response;
    int httpCode = postJson(heartbeatUrl, doc, response);

    if (httpCode == 200) {
        LOG_INFO("HTTP", "✅ Heartbeat OK");
        return true;
    } else {
        LOG_INFO("HTTP", "❌ Heartbeat lỗi %d", httpCode);
        return false;
    }
}
