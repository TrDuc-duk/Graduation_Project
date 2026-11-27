import L from "leaflet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addBaseTiles, FAIL_LIMIT, LOAD_TIMEOUT_MS, TILE_SOURCES, type TileSource } from "./mapTiles";

const SOURCES: TileSource[] = [
  { url: "https://a.example/{z}/{x}/{y}.png", attribution: "A" },
  { url: "https://b.example/{z}/{x}/{y}.png", attribution: "B" },
];

/** Bản đồ thật của Leaflet trên jsdom (jsdom không tải ảnh, nên sự kiện ô được bắn bằng tay). */
function setup() {
  const box = document.createElement("div");
  document.body.append(box);
  const map = L.map(box).setView([21.03, 105.85], 12);
  const tiles = addBaseTiles(map, SOURCES);
  const layer = () => {
    let found: L.TileLayer | undefined;
    map.eachLayer((l) => { if (l instanceof L.TileLayer) found = l; });
    return found!;
  };
  return { map, box, tiles, layer };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("tile nền tự chuyển nguồn", () => {
  it("nguồn mặc định: OSM Đức, rồi Esri, cuối cùng OSM France; không dùng nguồn cần khóa (CARTO)", () => {
    expect(TILE_SOURCES.map((s) => new URL(s.url.replace("{s}", "a")).hostname)).toEqual([
      "tile.openstreetmap.de", "server.arcgisonline.com", "a.tile.openstreetmap.fr",
    ]); // fmt: skip
    expect(TILE_SOURCES.every((s) => s.attribution.includes("OpenStreetMap"))).toBe(true);
  });

  it(`lỗi ${FAIL_LIMIT} ô khi chưa ô nào tải được → chuyển sang nguồn kế tiếp, gỡ lớp cũ`, () => {
    const { tiles, layer, map } = setup();
    for (let i = 0; i < FAIL_LIMIT - 1; i++) layer().fire("tileerror");
    expect(tiles.current()).toBe(0);
    layer().fire("tileerror");
    expect(tiles.current()).toBe(1);
    let count = 0;
    map.eachLayer((l) => { if (l instanceof L.TileLayer) count += 1; });
    expect(count).toBe(1);
    expect(layer().getAttribution?.()).toBe("B");
  });

  it("đã có ô tải được thì lỗi lẻ tẻ không đổi nguồn", () => {
    const { tiles, layer } = setup();
    layer().fire("tileload");
    for (let i = 0; i < FAIL_LIMIT * 2; i++) layer().fire("tileerror");
    expect(tiles.current()).toBe(0);
  });

  it("máy chủ treo: quá thời gian chưa có ô nào → chuyển nguồn; nguồn cuối thì giữ nguyên", () => {
    vi.useFakeTimers();
    const { tiles } = setup();
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS - 1);
    expect(tiles.current()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(tiles.current()).toBe(1);
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS * 3);
    expect(tiles.current()).toBe(1);
  });

  it("rời trang trước khi hết giờ thì không chuyển nguồn (không gắn lớp vào bản đồ đã gỡ)", () => {
    vi.useFakeTimers();
    const { tiles, box, map } = setup();
    map.off();
    map.remove();
    box.remove();
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS * 2);
    expect(tiles.current()).toBe(0);
  });
});
