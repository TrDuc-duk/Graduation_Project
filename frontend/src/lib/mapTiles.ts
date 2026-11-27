// Nguồn tile nền cho mọi bản đồ Leaflet (trang Bản đồ công khai, Admin: bản đồ node, chọn vị trí trạm).
// Không cần khóa API. Nguồn đầu lỗi liên tục hoặc treo thì tự chuyển sang nguồn kế tiếp.
// Kiểm tra 27/11/2026 từ mạng dev: tile.openstreetmap.org bị DNS chặn; OSM France chỉ phân giải IPv6 nên treo khi
// mạng không có IPv6; CARTO trả ảnh "API KEY REQUIRED" (vẫn mã 200, không phát hiện được) nên không dùng.
// VITE_MAP_TILE_URL (khi build) đặt một nguồn riêng lên đầu danh sách.
import L from "leaflet";

export interface TileSource {
  url: string;
  attribution: string;
  subdomains?: string;
}

const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export const TILE_SOURCES: TileSource[] = [
  ...(import.meta.env.VITE_MAP_TILE_URL ? [{ url: import.meta.env.VITE_MAP_TILE_URL as string, attribution: OSM }] : []),
  // Máy chủ của cộng đồng OpenStreetMap Đức, kiểu bản đồ OSM chuẩn
  { url: "https://tile.openstreetmap.de/{z}/{x}/{y}.png", attribution: `${OSM} · <a href="https://openstreetmap.de/">OSM DE</a>` },
  {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap",
  },
  { url: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", attribution: `${OSM} · <a href="https://www.openstreetmap.fr/">OSM France</a>` },
];

/** Số ô lỗi (chưa ô nào tải được) thì coi nguồn đang dùng là hỏng. */
export const FAIL_LIMIT = 4;
/** Máy chủ treo không trả lỗi: quá thời gian này chưa có ô nào tải được thì cũng chuyển nguồn. */
export const LOAD_TIMEOUT_MS = 8000;

/**
 * Gắn lớp tile nền vào bản đồ, tự chuyển sang nguồn kế tiếp khi nguồn hiện tại lỗi `FAIL_LIMIT` ô hoặc quá
 * `LOAD_TIMEOUT_MS` mà chưa tải được ô nào. Đã có ô tải được thì giữ nguồn đó (lỗi lẻ tẻ vài ô không đổi nguồn).
 * Trả về hàm cho biết chỉ số nguồn đang dùng.
 */
export function addBaseTiles(map: L.Map, sources: TileSource[] = TILE_SOURCES): { current: () => number } {
  let index = 0;
  let layer: L.TileLayer | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const use = (i: number) => {
    index = i;
    clearTimeout(timer);
    layer?.remove();
    const src = sources[i];
    const hasNext = i + 1 < sources.length;
    let failed = 0;
    let loaded = false;
    layer = L.tileLayer(src.url, { maxZoom: 19, attribution: src.attribution, subdomains: src.subdomains ?? "abc" });
    layer.on("tileload", () => {
      loaded = true;
      clearTimeout(timer);
    });
    layer.on("tileerror", () => {
      failed += 1;
      if (!loaded && failed >= FAIL_LIMIT && hasNext) use(i + 1);
    });
    layer.addTo(map);
    // bản đồ đã bị gỡ khỏi trang (rời trang trước khi hết giờ) thì thôi
    if (hasNext) timer = setTimeout(() => !loaded && map.getContainer().isConnected && use(i + 1), LOAD_TIMEOUT_MS);
  };

  map.on("unload", () => clearTimeout(timer));
  use(0);
  return { current: () => index };
}
