// Cấu hình bí mật của firmware. secrets.h bị .gitignore; secrets.example.h là mẫu để chép.
#pragma once
// Điền giá trị khớp PROVISION_KEY / GATEWAY_SECRETS trong docker/.env

#define SERVER_BASE_URL "https://your-server:8443"
#define PROVISION_KEY ""
#define GATEWAY_SECRET ""

// Chứng chỉ CA của máy chủ (PEM), bắt buộc: firmware kiểm chứng chỉ và tên máy chủ, không còn setInsecure.
// - Có domain (Let's Encrypt): dán ISRG Root X1 (https://letsencrypt.org/certs/isrgrootx1.pem).
// - Demo LAN (chứng chỉ tự ký): dán nội dung `docker compose exec certbot cat /certs/fullchain.pem`;
//   SAN phải có mục DNS: đúng tên/IP trong SERVER_BASE_URL (mbedtls 2.28 không so mục IP:), vd
//   TLS_SELF_SIGNED_SAN=IP:192.168.1.10,DNS:192.168.1.10 trong docker/.env.
// Bỏ khối chú thích dưới đây và dán từng dòng của file PEM:
/*
#define SERVER_CA_PEM \
    "-----BEGIN CERTIFICATE-----\n" \
    "MIIF...\n" \
    "-----END CERTIFICATE-----\n"
*/
