#pragma once
#include <WiFiClientSecure.h>
#include "secrets.h"

// =============================================================================
//  TLS — kiểm chứng chỉ máy chủ bằng SERVER_CA_PEM (không còn setInsecure)
//  Có domain: ISRG Root X1 của Let's Encrypt. Demo LAN: fullchain.pem tự ký của server
//  (docker compose exec certbot cat /certs/fullchain.pem), SAN phải chứa đúng tên/IP trong SERVER_BASE_URL.
// =============================================================================

#ifndef SERVER_CA_PEM
#error "Thiếu SERVER_CA_PEM trong include/secrets.h: dán chứng chỉ CA của máy chủ (xem firmware/README.md)"
#endif

/** Gắn CA của máy chủ vào client: sai chứng chỉ hoặc sai tên máy chủ thì không kết nối (chống giả máy chủ). */
inline void tls_configure(WiFiClientSecure& client) {
    client.setCACert(SERVER_CA_PEM);
}
