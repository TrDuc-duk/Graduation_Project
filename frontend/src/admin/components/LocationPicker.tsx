import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useId, useRef, useState } from "react";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const DEFAULT_CENTER: L.LatLngTuple = [21.0285, 105.8542]; // Hà Nội
const TILES = import.meta.env.VITE_MAP_TILE_URL ?? "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png";

/** Ô nhập → số; trống → null; không phải số → NaN (form báo tọa độ không hợp lệ). Dấu phẩy thập phân cũng nhận. */
function parse(text: string): number | null {
  const t = text.trim().replace(",", ".");
  return t === "" ? null : Number(t);
}

export interface LatLng {
  lat: number | null;
  lng: number | null;
}

/**
 * Chọn vị trí trạm: bấm vào bản đồ để đặt điểm, hoặc nhập vĩ độ/kinh độ (dùng được bằng bàn phím). Hai ô trống =
 * chưa có tọa độ (trạm chưa lên trang công khai).
 */
export function LocationPicker({ value, onChange }: { value: LatLng; onChange: (v: LatLng) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const id = useId();

  useEffect(() => {
    if (!boxRef.current) return;
    const start: L.LatLngTuple = value.lat != null && value.lng != null ? [value.lat, value.lng] : DEFAULT_CENTER;
    const map = L.map(boxRef.current, { zoomControl: true }).setView(start, value.lat != null ? 15 : 12);
    L.tileLayer(TILES, { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) =>
      onChangeRef.current({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) }),
    );
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // tạo bản đồ một lần (vị trí ban đầu đọc lúc tạo); điểm đã chọn cập nhật ở effect dưới
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = null;
    if (Number.isFinite(value.lat) && Number.isFinite(value.lng)) {
      markerRef.current = L.circleMarker([value.lat!, value.lng!], { radius: 9, color: "#15803d", weight: 3, fillOpacity: 0.4 }).addTo(map);
    }
  }, [value.lat, value.lng]);

  // Giữ nguyên chuỗi đang gõ ("21." chưa phải số trọn vẹn); chỉ đồng bộ lại khi điểm đổi từ bản đồ
  const [latText, setLatText] = useState(value.lat == null ? "" : String(value.lat));
  const [lngText, setLngText] = useState(value.lng == null ? "" : String(value.lng));
  useEffect(() => {
    if (!Object.is(value.lat, parse(latText))) setLatText(value.lat == null ? "" : String(value.lat));
    if (!Object.is(value.lng, parse(lngText))) setLngText(value.lng == null ? "" : String(value.lng));
    // chỉ phản ứng khi giá trị từ ngoài đổi
  }, [value.lat, value.lng]);
  return (
    <div className="tw:grid tw:gap-2">
      <div ref={boxRef} className="tw:h-56 tw:overflow-hidden tw:rounded-md tw:border" aria-label="Bản đồ chọn vị trí: bấm để đặt điểm" />
      <div className="tw:grid tw:grid-cols-2 tw:gap-2">
        <div className="tw:grid tw:gap-1.5">
          <Label htmlFor={`${id}-lat`}>Vĩ độ</Label>
          <Input id={`${id}-lat`} inputMode="decimal" value={latText} onChange={(e) => { setLatText(e.target.value); onChange({ ...value, lat: parse(e.target.value) }); }} />
        </div>
        <div className="tw:grid tw:gap-1.5">
          <Label htmlFor={`${id}-lng`}>Kinh độ</Label>
          <Input id={`${id}-lng`} inputMode="decimal" value={lngText} onChange={(e) => { setLngText(e.target.value); onChange({ ...value, lng: parse(e.target.value) }); }} />
        </div>
      </div>
    </div>
  );
}
