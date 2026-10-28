import { useQueryClient } from "@tanstack/react-query";
import { RadioTower } from "lucide-react";
import { useCallback, useMemo } from "react";
import { publicKeys } from "@/api/public";
import type { AqiLevel, StationOut, StationsGeoJson } from "@/api/publicTypes";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { StatusBanner } from "@/components/common/StatusBanner";
import { PageHeader } from "@/components/layout/PageHeader";
import { RefreshControl } from "@/components/layout/RefreshControl";
import { StationMap, stationLevel } from "@/components/map/StationMap";
import { Reveal } from "@/components/motion/Reveal";
import { useGeoJson, useScale } from "@/hooks/usePublicData";
import { useLive } from "@/hooks/usePublicLive";
import { useStationParam } from "@/hooks/useStationParam";
import { isOffline } from "@/lib/aqi";
import { EMPTY, formatAge, formatDateTime, formatNumber } from "@/lib/format";

/** GeoJSON → trạm (tọa độ lấy từ geometry do PostGIS dựng). */
export function fromGeoJson(data: StationsGeoJson): StationOut[] {
  return data.features.map((f) => ({ ...f.properties, longitude: f.geometry.coordinates[0], latitude: f.geometry.coordinates[1] }));
}

/** Trạm xếp theo AQI giờ giảm dần (ô nhiễm nhất lên đầu); trạm mất kết nối hoặc chưa có AQI giờ xuống cuối. */
export function byHourlyAqi(a: StationOut, b: StationOut): number {
  const v = (s: StationOut) => (!isOffline(s) && s.hourly?.aqi != null ? s.hourly.aqi : -1);
  return v(b) - v(a);
}

/**
 * Trang Bản đồ kiểu IQAir: bản đồ trạm công khai với marker màu theo AQI giờ, bấm marker xem popup; dưới bản đồ là
 * danh sách trạm xếp theo AQI giờ, bấm một dòng để mở trạm trên bản đồ. Trạm đang chọn nằm trên URL (`?station=`).
 */
export function MapPage() {
  const live = useLive();
  const client = useQueryClient();
  const { code, select } = useStationParam();
  const geo = useGeoJson();
  const scale = useScale();
  const stations = useMemo(() => (geo.data ? fromGeoJson(geo.data).sort(byHourlyAqi) : []), [geo.data]);
  const onSelect = useCallback((id: string | null) => select(id), [select]);
  const updatedAt = geo.dataUpdatedAt ? new Date(geo.dataUpdatedAt) : null;

  return (
    <>
      <PageHeader
        eyebrow="Bản đồ"
        title="Bản đồ chất lượng không khí"
        subtitle={`Chỉ số AQI Mỹ theo giờ tại các trạm quan trắc${geo.data ? ` · ${stations.length} trạm` : ""}`}
        actions={
          <RefreshControl
            lastSuccessAt={updatedAt}
            loading={geo.isFetching}
            onRefresh={() => void client.invalidateQueries({ queryKey: publicKeys.geojson() })}
            status={live.status}
          />
        }
      />

      {geo.isError && !geo.data && <ErrorState message={geo.error.message} onRetry={() => void geo.refetch()} />}
      {geo.isPending && <div className="skeleton skeleton--map" aria-busy="true" aria-label="Đang tải bản đồ" />}

      {geo.data && (
        <main className="overview">
          {geo.isRefetchError && (
            <StatusBanner tone="offline" title="Mất kết nối tới máy chủ">
              Đang hiển thị dữ liệu tải lúc {updatedAt ? formatDateTime(updatedAt) : EMPTY}; tự thử lại.
            </StatusBanner>
          )}
          <Reveal order={0}>
            <StationMap stations={stations} levels={scale.data?.items} selectedId={code} onSelect={onSelect} />
          </Reveal>
          {stations.length === 0 ? (
            <EmptyState icon={RadioTower} title="Chưa có trạm hoạt động">
              Trạm xuất hiện trên bản đồ khi được duyệt và có tọa độ.
            </EmptyState>
          ) : (
            <Reveal order={1}>
              <StationList stations={stations} levels={scale.data?.items} selectedId={code} onSelect={select} />
            </Reveal>
          )}
        </main>
      )}
    </>
  );
}

/** Danh sách trạm: ô màu AQI giờ, tên, mã, PM2.5, độ mới dữ liệu, nhãn mất kết nối / mô phỏng. */
function StationList({
  stations,
  levels,
  selectedId,
  onSelect,
}: {
  stations: StationOut[];
  levels: AqiLevel[] | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="card" aria-labelledby="stations-title">
      <h2 id="stations-title" className="card__title">Các trạm quan trắc</h2>
      <p className="card__sub">Xếp theo AQI giờ, cao nhất ở đầu · bấm một trạm để xem trên bản đồ</p>
      <ol className="station-list">
        {stations.map((s) => {
          const level = stationLevel(s, levels);
          return (
            <li key={s.id}>
              <button
                type="button"
                className="station-row"
                aria-current={s.id === selectedId ? "true" : undefined}
                onClick={() => {
                  onSelect(s.id);
                  document.querySelector(".map")?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                <span className="station-row__aqi" style={level ? { background: level.color, color: level.text_color } : undefined}>
                  {s.hourly?.aqi ?? EMPTY}
                </span>
                <span className="station-row__name">
                  <strong>{s.name}</strong>
                  <small>
                    {s.id}
                    {s.district && ` · ${s.district}`}
                  </small>
                </span>
                <span className="station-row__value">
                  PM2.5 <strong>{formatNumber(s.latest?.pm25)}</strong>
                </span>
                <span className="station-row__tags">
                  <small>{s.latest ? formatAge(s.latest.age_minutes * 60) : EMPTY}</small>
                  {isOffline(s) && <span className="tag tag--pending">Mất kết nối</span>}
                  {s.is_simulated && <span className="tag tag--sim">Mô phỏng</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
