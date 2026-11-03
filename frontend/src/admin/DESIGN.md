# Design system — khu quản trị (`/admin`)

Nguồn: skill ui-ux-pro-max (truy vấn "IoT monitoring admin dashboard data-dense", dial variance 3 · motion 2 ·
density 8 → phong cách Minimalism & Swiss, mật độ dashboard), điều chỉnh để đồng bộ với trang công khai.

## Nguyên tắc

- **Phong cách:** tối giản, dạng lưới, chữ rõ, ít trang trí; dữ liệu là trọng tâm (bảng, số, trạng thái).
- **Nền trung tính:** trang xám rất nhạt `#f8fafc`, thẻ và thanh bên trắng có viền `#e2e8f0`; không đổ bóng, không gradient.
- **Một màu nhấn** là xanh lá thương hiệu `#15803d`: nút hành động chính, liên kết, mục điều hướng đang chọn (nền
  `#f0fdf4` + vạch trái). Hover dùng xám trung tính, không dùng màu nhấn.
- **Trạng thái** luôn có chữ hoặc icon kèm màu (không truyền thông tin chỉ bằng màu): thành công `#15803d`/`#dcfce7`,
  cảnh báo `#b45309`/`#fef3c7`, thông tin `#0369a1`/`#e0f2fe`, lỗi `#b91c1c`/`#fee2e2`. Màu AQI luôn lấy từ
  `/public/aqi-scale`, không hardcode.
- **Chữ:** Be Vietnam Pro (cùng trang công khai, đủ dấu tiếng Việt, tự host — không tải font ngoài vì CSP); số liệu
  dùng `tabular-nums`; payload/ID dùng font mono hệ thống.
- **Mật độ:** bảng hàng ~40px, khoảng cách 8–24px; vùng bấm tối thiểu 36–44px.
- **Bố cục trang:** breadcrumb "Nhóm › Trang" ở thanh trên; tiêu đề trang (h1 24px) + mô tả ngắn + hành động chính bên
  phải; trang chi tiết có liên kết quay lại. Thanh bên chia nhóm: Giám sát, Thiết bị, Dữ liệu & dự báo, Vận hành, Cá nhân;
  mục "Chờ duyệt" có số thiết bị đang chờ.
- **Danh sách:** mọi danh sách dùng `DataPanel` (thanh lọc → bảng sát mép → chân phân trang). Ô tìm kiếm `SearchField`, bộ lọc
  `NativeSelect`; phân trang chỉ hiện nút khi có hơn một trang. Tiêu đề cột chữ 12px màu phụ trên nền xám nhạt; cột số căn
  phải, `tabular-nums`; thao tác của hàng ở cột cuối căn phải.
- **Trạng thái:** `StatusBadge` (chấm + chữ) dùng chung; thẻ chỉ số `Stat` chỉ tô màu giá trị khi cần chú ý (cảnh báo/lỗi).
  Kết quả thao tác hiện bằng `Notice` (vùng live), lỗi bằng `ErrorPanel` có nút thử lại, rỗng bằng `EmptyPanel` có gợi ý.
- **Biểu mẫu:** chia nhóm bằng `fieldset`/`legend` (vd Thông tin trạm, Vận hành, Vị trí, Hiển thị); nhãn 14px luôn hiện;
  lỗi ngay dưới trường (`aria-describedby`); nút gửi ở cuối form, căn phải.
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
