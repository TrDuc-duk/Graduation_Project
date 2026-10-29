import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import type { AdminNode } from "@/admin/api/types";
import { CONNECTIVITY, NODE_STATUS } from "@/admin/lib/labels";

const TILES = import.meta.env.VITE_MAP_TILE_URL ?? "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png";
const COLOR: Record<string, string> = { online: "#15803d", offline: "#b91c1c", unknown: "#64748b" };

/** Bản đồ node có tọa độ: màu theo kết nối (kèm nhãn trong tooltip), bấm điểm để mở chi tiết node. */
export function NodesMap({ nodes }: { nodes: AdminNode[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const placed = useMemo(() => nodes.filter((n) => n.latitude != null && n.longitude != null), [nodes]);
  useEffect(() => {
    if (!boxRef.current) return;
    const map = L.map(boxRef.current).setView([21.0285, 105.8542], 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    const pts: L.LatLngTuple[] = [];
    for (const n of placed) {
      const p: L.LatLngTuple = [n.latitude!, n.longitude!];
      pts.push(p);
      L.circleMarker(p, { radius: 8, color: "#fff", weight: 2, fillColor: COLOR[n.connectivity] ?? COLOR.unknown, fillOpacity: 1 })
        .bindTooltip(`${n.station_code} · ${n.name} — ${NODE_STATUS[n.status] ?? n.status}, ${CONNECTIVITY[n.connectivity] ?? n.connectivity}`)
        .on("click", () => navigate(`/admin/nodes/${n.id}`))
        .addTo(map);
    }
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
    return () => {
      map.remove();
    };
  }, [placed, navigate]);
  return (
    <div>
      <div ref={boxRef} className="tw:h-96 tw:overflow-hidden tw:rounded-lg tw:border" aria-label="Bản đồ node" />
      <p className="tw:mt-2 tw:text-xs tw:text-muted-foreground">
        {placed.length}/{nodes.length} node trên trang này có tọa độ · xanh: trực tuyến, đỏ: mất kết nối, xám: chưa rõ.
      </p>
    </div>
  );
}
