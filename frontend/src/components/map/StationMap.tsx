import "leaflet/dist/leaflet.css";
import { scale, spring, useShouldReduceMotion, useTempoTransition } from "@animate-ui/react/utils/motion";
import L from "leaflet";
import { LocateFixed, Maximize2, Minimize2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { AqiLevel, StationOut } from "@/api/publicTypes";
import { isOffline, levelByKey } from "@/lib/aqi";
import i18n from "@/i18n";
import { EMPTY, formatDateTime, formatNumber, formatTime } from "@/lib/format";

// Khung nhìn mặc định khi chưa trạm nào có tọa độ: toàn Việt Nam
const VIETNAM: L.LatLngTuple = [16.2, 106.3];
const VIETNAM_ZOOM = 5;
// Tile nền từ dữ liệu OpenStreetMap, kiểu HOT (màu dịu) do OpenStreetMap France phục vụ, không cần khóa API.
// tile.openstreetmap.org bị DNS mạng dev chặn; có thể đổi nguồn tile qua biến VITE_MAP_TILE_URL khi build.
const TILES = import.meta.env.VITE_MAP_TILE_URL ?? "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png";
const tileCredit = () =>
  `© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · ${i18n.t("map.attribution")} <a href="https://www.openstreetmap.fr/">OSM France</a>`;

interface Props {
  stations: StationOut[];
  levels: AqiLevel[] | undefined;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Vị trí của trạm (trạm công khai luôn có tọa độ). */
function position(n: StationOut): L.LatLngTuple {
  return [n.latitude, n.longitude];
}

/** Mức AQI giờ của trạm (màu marker); chưa có AQI giờ → null (marker xám). */
export function stationLevel(s: StationOut, levels: AqiLevel[] | undefined): AqiLevel | null {
  return s.hourly?.aqi != null ? levelByKey(levels, s.hourly.level) : null;
}

/** Marker tròn màu theo mức AQI giờ, số AQI giờ ở giữa (giống IQAir); trạm mất kết nối thì viền đứt. */
function markerIcon(station: StationOut, level: AqiLevel | null, active: boolean): L.DivIcon {
  const aqi = station.hourly?.aqi;
  const classes = ["map-marker", isOffline(station) && "map-marker--stale", active && "map-marker--active"];
  const style = level ? `background:${level.color};color:${level.text_color}` : "";
  return L.divIcon({
    className: "",
    html: `<span class="${classes.filter(Boolean).join(" ")}" style="${style}">${aqi ?? EMPTY}</span>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

/**
 * Bản đồ trạm kiểu IQAir (Leaflet + tile OpenStreetMap): marker tròn màu theo AQI giờ, bấm để mở popup
 * (nội dung React qua portal); nút toàn màn hình, nút về các trạm, nút zoom; chú giải 6 mức AQI ở đáy.
 */
export function StationMap({ stations, levels, selectedId, onSelect }: Props) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const popupRef = useRef<L.Popup | null>(null);
  const [popupEl] = useState(() => document.createElement("div"));
  const [fullscreen, setFullscreen] = useState(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const fittedRef = useRef(false);

  const selected = stations.find((s) => s.id === selectedId) ?? null;
  const selectedPos = selected ? position(selected) : null;

  // Đưa khung nhìn về vừa đủ các trạm có tọa độ (không có trạm nào thì về toàn Việt Nam)
  const fitStations = useCallback(() => {
    const map = mapRef.current;
    const points = stations.map(position);
    if (!map) return;
    if (points.length === 0) map.setView(VIETNAM, VIETNAM_ZOOM);
    else map.fitBounds(L.latLngBounds(points), { padding: [60, 60], maxZoom: 14 });
  }, [stations]);

  // Tạo bản đồ một lần: lớp tile nền, nút zoom góc dưới phải, popup dùng chung; gỡ khi rời trang
  useEffect(() => {
    if (!boxRef.current) return;
    const map = L.map(boxRef.current, { zoomControl: false }).setView(VIETNAM, VIETNAM_ZOOM);
    L.tileLayer(TILES, { maxZoom: 19, attribution: tileCredit() }).addTo(map);
    L.control.zoom({ position: "bottomright", zoomInTitle: i18n.t("map.zoomIn"), zoomOutTitle: i18n.t("map.zoomOut") }).addTo(map);
    map.attributionControl.setPrefix(false);
    layerRef.current = L.layerGroup().addTo(map);
    popupRef.current = L.popup({ closeButton: false, offset: [0, -14], maxWidth: 300, minWidth: 240 }).setContent(popupEl);
    map.on("popupclose", () => onSelectRef.current(null));
    mapRef.current = map;
    return () => {
      map.off(); // gỡ listener trước: map.remove() đóng popup, không để nó gọi onSelect(null) khi đang rời trang
      map.remove();
      mapRef.current = null;
    };
  }, [popupEl]);

  // Vẽ lại marker mỗi lần có dữ liệu mới; lần đầu có dữ liệu thì khớp khung nhìn với các trạm
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const s of stations) {
      const level = stationLevel(s, levels);
      L.marker(position(s), {
        icon: markerIcon(s, level, s.id === selectedId),
        title: i18n.t("map.markerTitle", { code: s.id, name: s.name, aqi: s.hourly?.aqi ?? i18n.t("map.noAqi") }) + (level ? `, ${level.label}` : ""),
        riseOnHover: true,
        keyboard: true,
      })
        .on("click", () => onSelectRef.current(s.id))
        .addTo(layer);
    }
    if (!fittedRef.current) {
      fittedRef.current = true;
      fitStations();
    }
  }, [stations, levels, selectedId, fitStations]);

  // Trạm được chọn có tọa độ: mở popup tại trạm (Leaflet tự dời bản đồ cho popup lọt khung); bỏ chọn thì đóng
  useEffect(() => {
    const map = mapRef.current;
    const popup = popupRef.current;
    if (!map || !popup) return;
    if (selectedPos) popup.setLatLng(selectedPos).openOn(map);
    else if (popup.isOpen()) map.closePopup(popup);
    // phụ thuộc vào tọa độ (số) thay vì mảng mới tạo mỗi lần polling, để popup không mở lại liên tục
  }, [selectedPos?.[0], selectedPos?.[1], selectedId]);

  // Nội dung popup (React) vừa đổi: báo Leaflet đo lại kích thước popup
  useLayoutEffect(() => {
    popupRef.current?.update();
  });

  // Vào/ra toàn màn hình (kể cả khi nhấn Esc của trình duyệt): cập nhật nút và cho Leaflet đo lại khung
  useEffect(() => {
    const onChange = () => {
      setFullscreen(document.fullscreenElement === frameRef.current);
      mapRef.current?.invalidateSize();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen?.();
  };


  return (
    <div ref={frameRef} className={`map ${fullscreen ? "map--fullscreen" : ""}`}>
      <div ref={boxRef} className="map__viewport" aria-label={t("map.viewport")} />

      <div className="map__tools">
        <button type="button" className="map-ctrl" onClick={toggleFullscreen} aria-label={fullscreen ? t("map.fullscreenExit") : t("map.fullscreen")}>
          {fullscreen ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
        </button>
        <button type="button" className="map-ctrl" onClick={fitStations} aria-label={t("map.fit")}>
          <LocateFixed size={18} aria-hidden="true" />
        </button>
      </div>

      {stations.length === 0 && <p className="map__notice">{t("map.noPublic")}</p>}

      {levels && (
        <ol className="map__legend" aria-label={t("map.legend")}>
          {levels.map((l) => (
            <li key={l.level} style={{ background: l.color, color: l.text_color }}>
              {l.label}
            </li>
          ))}
        </ol>
      )}

      {selected &&
        createPortal(
          <StationPopup key={selected.id} station={selected} level={stationLevel(selected, levels)} onClose={() => onSelect(null)} />,
          popupEl,
        )}
    </div>
  );
}

/** Nội dung popup: AQI giờ và mức, AQI tức thời, PM2.5, PM10, thời điểm, liên kết sang Tổng quan và Lịch sử. */
function StationPopup({ station, level, onClose }: { station: StationOut; level: AqiLevel | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { latest, hourly } = station;
  // Chỉ animate nội dung bên trong (khung popup do Leaflet định vị bằng transform riêng): mọc từ phía marker
  // (đáy giữa) từ scale.popover trên spring.pop; giảm chuyển động thì chỉ mờ dần. Đổi trạm (key) thì chạy lại.
  const reduce = useShouldReduceMotion();
  const pop = useTempoTransition(spring.pop);
  const from = reduce ? "scale(1)" : `scale(${scale.popover})`;
  return (
    <motion.div
      className="map-popup"
      style={{ transformOrigin: "50% 100%" }}
      initial={{ opacity: 0, transform: from }}
      animate={{ opacity: 1, transform: "scale(1)" }}
      transition={pop}
    >
      <div className="map-popup__head">
        <div>
          <p className="map-popup__name">{station.name}</p>
          <p className="map-popup__code">
            {station.id}
            {station.district && ` · ${station.district}`}
            {station.is_simulated && ` · ${t("common.simulated")}`}
          </p>
        </div>
        <button type="button" className="map-popup__close" onClick={onClose} aria-label={t("common.close")}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <p className="map-popup__aqi" style={level ? { background: level.color, color: level.text_color } : undefined}>
        <strong>{hourly?.aqi ?? EMPTY}</strong>
        <span>
          {level ? level.label : t("map.noHourly")}
          {hourly && <small>{t("map.hourUntil", { time: formatTime(Date.parse(hourly.hour_end)) })}</small>}
        </span>
      </p>
      <dl className="map-popup__stats">
        <div>
          <dt>{t("aqi.instant")}</dt>
          <dd>{latest?.aqi_instant ?? EMPTY}</dd>
        </div>
        <div>
          <dt>PM2.5</dt>
          <dd>{formatNumber(latest?.pm25)}</dd>
        </div>
        <div>
          <dt>PM10</dt>
          <dd>{formatNumber(latest?.pm10)}</dd>
        </div>
      </dl>
      <p className="map-popup__time">
        {t("map.measured", { time: formatDateTime(latest?.measured_at) })}
        {isOffline(station) && <span className="tag tag--pending">{t("common.offline")}</span>}
      </p>
      <p className="map-popup__links">
        <Link to={`/?station=${station.id}`}>{t("nav.overview")}</Link>
        <Link to={`/history?station=${station.id}`}>{t("nav.history")}</Link>
      </p>
    </motion.div>
  );
}
