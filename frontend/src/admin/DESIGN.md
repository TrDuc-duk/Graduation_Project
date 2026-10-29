# Design system — khu quản trị (`/admin`)

Nguồn: skill ui-ux-pro-max (truy vấn "IoT monitoring admin dashboard data-dense", dial variance 3 · motion 2 ·
density 8 → phong cách Minimalism & Swiss, mật độ dashboard), điều chỉnh để đồng bộ với trang công khai.

## Nguyên tắc

- **Phong cách:** tối giản, dạng lưới, chữ rõ, ít trang trí; dữ liệu là trọng tâm (bảng, số, trạng thái).
- **Nền sáng** như trang công khai; **thanh bên slate tối** (`--ad-sidebar` `#0f172a`) để tách khu điều hướng.
- **Màu nhấn** là xanh lá thương hiệu: `#15803d` cho nút chính/chữ/viền (chữ trắng 5.0:1); `#4ade80` chỉ làm nền
  biểu tượng thương hiệu với chữ `#14532d`.
- **Trạng thái** luôn có chữ hoặc icon kèm màu (không truyền thông tin chỉ bằng màu): thành công `#15803d`/`#dcfce7`,
  cảnh báo `#b45309`/`#fef3c7`, thông tin `#0369a1`/`#e0f2fe`, lỗi `#b91c1c`/`#fee2e2`. Màu AQI luôn lấy từ
  `/public/aqi-scale`, không hardcode.
- **Chữ:** Be Vietnam Pro (cùng trang công khai, đủ dấu tiếng Việt, tự host — không tải font ngoài vì CSP); số liệu
  dùng `tabular-nums`; payload/ID dùng font mono hệ thống.
- **Mật độ:** bảng hàng ~40px, khoảng cách 8–24px; vùng bấm tối thiểu 36–44px.
- **Chuyển động:** nhẹ (Animate UI qua codemod cho dialog, menu, select, tabs, tooltip, sheet, switch); tôn trọng
  `prefers-reduced-motion`.
- **Truy cập:** tương phản ≥ 4.5:1, vòng focus `ring` hiện rõ, form có nhãn và lỗi cạnh trường, bảng dùng được bằng
  bàn phím, không `dangerouslySetInnerHTML` (payload hiển thị dạng text trong `<pre>`).

## Kỹ thuật (cô lập khỏi trang công khai)

- Tailwind v4 + shadcn/ui (`components.json`, style new-york, prefix `tw`) chỉ trong `src/admin/`; trang công khai vẫn
  là CSS thuần (`src/styles/global.css`).
- `admin.css`: không nạp preflight; utilities có prefix `tw:` và nằm ngoài `@layer` (thắng reset theo thẻ của
  `global.css`); reset tối thiểu của Admin nằm trong `@layer admin-base`; chỉ quét `src/admin`.
- Biến màu có tiền tố `--ad-` và chỉ được định nghĩa dưới `[data-admin]`, gắn lên `<body>` khi khu Admin đang mở (gỡ
  khi rời) → portal của dialog/menu nằm trong `body` vẫn có theme, trang công khai không bị đổi (kiểm thử E2E
  "trang công khai giữ nguyên giao diện").
- State phiên đăng nhập: Zustand (FE2), access token chỉ trong bộ nhớ; dữ liệu server: TanStack Query, khóa `["admin", …]`,
  xóa cả nhóm khi phiên kết thúc.
