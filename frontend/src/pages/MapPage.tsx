import { useQueryClient } from "@tanstack/react-query";
import { RadioTower } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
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
        eyebrow={t("map.eyebrow")}
        title={t("map.title")}
        subtitle={`${t("map.subtitle")}${geo.data ? t("map.count", { count: stations.length }) : ""}`}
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
      {geo.isPending && <div className="skeleton skeleton--map" aria-busy="true" aria-label={t("map.loading")} />}

      {geo.data && (
        <main className="overview">
          {geo.isRefetchError && (
            <StatusBanner tone="offline" title={t("common.serverOffline")}>
              {t("common.serverOfflineBody", { time: updatedAt ? formatDateTime(updatedAt) : EMPTY })}
            </StatusBanner>
          )}
          <Reveal order={0}>
            <StationMap stations={stations} levels={scale.data?.items} selectedId={code} onSelect={onSelect} />
          </Reveal>
          {stations.length === 0 ? (
            <EmptyState icon={RadioTower} title={t("common.noStations")}>
              {t("map.noStationsBody")}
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
  const { t } = useTranslation();
  return (
    <section className="card" aria-labelledby="stations-title">
      <h2 id="stations-title" className="card__title">{t("map.listTitle")}</h2>
      <p className="card__sub">{t("map.listSub")}</p>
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
                  {isOffline(s) && <span className="tag tag--pending">{t("common.offline")}</span>}
                  {s.is_simulated && <span className="tag tag--sim">{t("common.simulated")}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
