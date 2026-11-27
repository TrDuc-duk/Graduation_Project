import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Cloud, CloudFog, Droplets, MapPinned, RadioTower, Thermometer, TriangleAlert, Wind } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { fetchOverview, publicKeys } from "@/api/public";
import type { AqiLevel, ForecastOut, LatestOut, Series, StationDetail } from "@/api/publicTypes";
import { AqiCard } from "@/components/aqi/AqiCard";
import { AqiScale } from "@/components/aqi/AqiScale";
import { AqiToast } from "@/components/aqi/AqiToast";
import { HealthAdvice } from "@/components/aqi/HealthAdvice";
import { WhoBand } from "@/components/aqi/WhoBand";
import { type ChartSeries, SeriesChart } from "@/components/charts/SeriesChart";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { StationPicker } from "@/components/common/StationPicker";
import { StatusBanner } from "@/components/common/StatusBanner";
import { ForecastStrip, errorText } from "@/components/forecast/ForecastStrip";
import { PageHeader } from "@/components/layout/PageHeader";
import { RefreshControl } from "@/components/layout/RefreshControl";
import { NearestStation, useNearestState } from "@/components/stations/NearestStation";
import { RankingCard } from "@/components/stations/RankingCard";
import { MetricCard } from "@/components/metrics/MetricCard";
import { Reveal } from "@/components/motion/Reveal";
import { WeatherDetails } from "@/components/weather/WeatherDetails";
import { WeatherGlass } from "@/components/weather/WeatherGlass";
import { isNotFound, useForecast, useScale, useSeries, useStation, useStations, useWeather } from "@/hooks/usePublicData";
import { useLive } from "@/hooks/usePublicLive";
import { useStationParam } from "@/hooks/useStationParam";
import i18n from "@/i18n";
import { getStationAqi, isOffline, levelByKey, levelByValue } from "@/lib/aqi";
import { formatAge, formatDateTime } from "@/lib/format";

const CHART_FORECAST_HOURS = 24; // biểu đồ nối dự báo tới +24 giờ; đủ 24 mốc (tới 72 giờ) ở bảng dự báo
const HOUR_SERIES = { metrics: ["aqi", "pm25", "pm10", "temperature", "humidity"] as const, resolution: "hour" as const };

/**
 * Trang Tổng quan cho một trạm công khai (`?station=ST001`): ưu tiên AQI giờ, dùng AQI tức thời tham khảo khi
 * chưa có AQI giờ. Màu, cảnh báo và khuyến nghị cùng nguồn; có thông số đo, thời tiết, dự báo và biểu đồ 24 giờ
 * nối dự báo. Không có trạm trên URL → trạm mặc định của hệ thống hoặc trạm đầu danh sách.
 */
export function OverviewPage() {
  const { t } = useTranslation();
  const live = useLive();
  const client = useQueryClient();
  const { code: param, invalid, legacyNode, select } = useStationParam();
  const stations = useStations();
  const overview = useQuery({ queryKey: publicKeys.overview(), queryFn: ({ signal }) => fetchOverview(signal) });
  const list = stations.data?.items ?? [];
  const fallback = overview.data?.default_station_id ?? list[0]?.id ?? null;
  const code = param ?? (legacyNode || invalid ? null : fallback);

  const scale = useScale();
  const station = useStation(code);
  const forecast = useForecast(code);
  const weather = useWeather(code);
  const series = useSeries(code, { metrics: [...HOUR_SERIES.metrics], resolution: HOUR_SERIES.resolution });
  const levels = scale.data?.items;
  const [nearest, setNearest] = useNearestState();

  const refresh = () => void client.invalidateQueries({ queryKey: code ? publicKeys.stationAll(code) : publicKeys.all });
  const updatedAt = station.dataUpdatedAt ? new Date(station.dataUpdatedAt) : null;
  const refreshControl = (
    <RefreshControl lastSuccessAt={updatedAt} loading={station.isFetching} onRefresh={refresh} status={live.status} />
  );
  const header = (subtitle?: string) => (
    <PageHeader eyebrow={t("overview.eyebrow")} title={t("overview.title")} subtitle={subtitle} actions={refreshControl} />
  );
  const picker = list.length > 0 && (
    <div className="station-bar">
      <StationPicker stations={list} value={code} onChange={select} />
      <NearestStation onSelect={select} state={nearest} setState={setNearest} />
    </div>
  );

  if (stations.isError && !stations.data) {
    return (
      <>
        {header()}
        <ErrorState message={stations.error.message} onRetry={() => void stations.refetch()} />
      </>
    );
  }
  if (stations.isPending || (code && station.isPending)) {
    return (
      <>
        {header()}
        {picker}
        <LoadingSkeleton />
      </>
    );
  }
  if (list.length === 0) {
    return (
      <>
        {header()}
        <EmptyState icon={RadioTower} title={t("common.noStations")}>
          {t("overview.noStationsBody")}
        </EmptyState>
      </>
    );
  }
  if (!code || (station.isError && isNotFound(station.error))) {
    // Không tự nhảy sang trạm khác: người dùng chọn rõ trạm muốn xem
    const title = legacyNode
      ? t("overview.legacyTitle")
      : param
        ? t("overview.notFoundTitle", { code: param })
        : invalid
          ? t("overview.invalidTitle")
          : t("overview.chooseTitle");
    return (
      <>
        {header()}
        <EmptyState icon={MapPinned} title={title} action={<StationPicker stations={list} value={null} onChange={select} />}>
          {legacyNode ? t("overview.legacyBody") : t("overview.notFoundBody")}
        </EmptyState>
      </>
    );
  }
  if (station.isError || !station.data) {
    return (
      <>
        {header()}
        {picker}
        <ErrorState message={station.error?.message ?? t("overview.stationLoadFailed")} onRetry={() => void station.refetch()} />
      </>
    );
  }

  const st = station.data;
  const aqi = getStationAqi(st, levels);
  const level = aqi.level;
  return (
    <main className="overview">
      <section className="ov-hero">
        <div className="ov-hero__text">
          <p className="ov-hero__crumbs">
            {t("overview.crumbs")} / {st.district ?? "—"} / <strong>{st.id}</strong>
            {st.is_simulated && <span className="tag tag--sim">{t("common.simulated")}</span>}
            <OfflineChip station={st} />
          </p>
          <h1>{t("overview.heading", { name: st.name })}</h1>
          <p className="ov-hero__sub">
            {aqi.source === "instant" ? t("overview.subInstant") : t("overview.subHourly")}
            {st.latest && t("overview.subLatest", { time: formatDateTime(st.latest.measured_at) })}
          </p>
        </div>
        <div className="ov-hero__actions">{refreshControl}</div>
        <AqiCard station={st} aqi={aqi} units={st.units} levels={levels} aside={weather.data && <WeatherGlass weather={weather.data} />} />
      </section>

      {picker}

      <AqiToast station={st.id} stationName={st.name} level={levelByKey(levels, st.hourly?.level)} />
      <div className="banners" aria-live="polite">
        <Banners station={st} offline={station.isRefetchError} lastSuccessAt={updatedAt} />
      </div>

      {/* Khuyến nghị sức khỏe ngay dưới cảnh báo, trước số đo: thứ người xem cần nhất */}
      <Reveal order={0}>
        <HealthAdvice level={level} stale={isOffline(st)} source={aqi.source} />
      </Reveal>

      <Reveal order={0}>
        <div className="ov-grid">
          <Metrics latest={st.latest} units={st.units} />
          <div className="ov-side">
            <StationInfo station={st} />
            {levels && (
              <section className="card ov-scale" aria-labelledby="scale-title">
                <h2 id="scale-title" className="card__title">{t("aqi.scale")}</h2>
                <p className="card__sub">{t("aqi.scaleSub")}</p>
                <AqiScale levels={levels} current={level} vertical />
              </section>
            )}
          </div>
        </div>
      </Reveal>

      {weather.data && (
        <Reveal order={1}>
          <WeatherDetails weather={weather.data} stationName={st.name} />
        </Reveal>
      )}

      {forecast.data && (
        <Reveal order={1}>
          <ForecastStrip data={forecast.data} levels={levels} />
        </Reveal>
      )}
      {forecast.isError && (
        <StatusBanner tone="warning" title={t("overview.forecastFailed")}>
          {forecast.error.message}
        </StatusBanner>
      )}

      <WhoBand pm25={st.latest?.pm25} />

      <Reveal order={3}>
        <RankingCard current={st.id} levels={levels} onSelect={select} />
      </Reveal>

      <Reveal order={4}>
        <DayCharts series={series.data} forecast={forecast.data} levels={levels} station={st} />
      </Reveal>
    </main>
  );
}

/** Nhãn nhỏ "Trạm mất kết nối" cạnh mã trạm ở đầu trang (thay dải cảnh báo to); chi tiết hiện khi rê chuột và
 *  được đọc cho trình đọc màn hình. Chỉ hiện khi trạm thật mất kết nối và đã từng có số đo. */
function OfflineChip({ station }: { station: StationDetail }) {
  const { t } = useTranslation();
  const { freshness, latest } = station;
  if (!isOffline(station) || !latest) return null;
  const detail = t("overview.stationOfflineBody", {
    time: formatDateTime(freshness.last_received_at ?? latest.measured_at),
    age: formatAge(freshness.age_s),
  });
  return (
    <span className="status-chip status-chip--warn" title={detail}>
      <TriangleAlert size={13} aria-hidden="true" />
      {t("overview.stationOffline")} · {formatAge(freshness.age_s)}
      <span className="sr-only">. {detail}</span>
    </span>
  );
}

/** Dải trạng thái: mất kết nối máy chủ, chưa có số đo, trạm mô phỏng (trạm mất kết nối là nhãn nhỏ ở đầu trang). */
function Banners({ station, offline, lastSuccessAt }: { station: StationDetail; offline: boolean; lastSuccessAt: Date | null }) {
  const { t } = useTranslation();
  const { latest } = station;
  return (
    <>
      {offline && (
        <StatusBanner tone="offline" title={t("common.serverOffline")}>
          {t("common.serverOfflineBody", { time: lastSuccessAt ? formatDateTime(lastSuccessAt) : "—" })}
        </StatusBanner>
      )}
      {!latest && (
        <StatusBanner tone="info" title={t("overview.noReadings")}>
          {station.is_simulated ? t("overview.noReadingsSim") : t("overview.noReadingsReal")}
        </StatusBanner>
      )}
      {station.is_simulated && (
        <StatusBanner tone="info" title={t("overview.simTitle")}>
          {t("overview.simBody")}
        </StatusBanner>
      )}
    </>
  );
}

/** Các thẻ thông số của số đo tin cậy mới nhất; "—" là cảm biến không có số đo hợp lệ. */
function Metrics({ latest, units }: { latest: LatestOut | null; units: Record<string, string> }) {
  const { t } = useTranslation();
  return (
    <section className="card" aria-labelledby="metrics-title">
      <h2 id="metrics-title" className="card__title">{t("metrics.title")}</h2>
      <p className="card__sub">{t("metrics.sub")}</p>
      <div className="metrics">
        <MetricCard label="PM2.5" value={latest?.pm25} unit={units.pm25} icon={CloudFog} hint={t("metrics.pm25Hint")} />
        <MetricCard label="PM10" value={latest?.pm10} unit={units.pm10} icon={Cloud} hint={t("metrics.pm10Hint")} />
        <MetricCard label={t("common.temperature")} value={latest?.temperature} unit={units.temperature} icon={Thermometer} hint={t("metrics.tempHint")} />
        <MetricCard label={t("common.humidity")} value={latest?.humidity} unit={units.humidity} icon={Droplets} hint={t("metrics.humidityHint")} />
      </div>
      <div className="metrics metrics--minor">
        <MetricCard minor label="eCO₂" value={latest?.co2} unit={units.co2} digits={0} icon={Wind} hint={t("metrics.co2Hint")} />
        <MetricCard minor label="TVOC" value={latest?.tvoc} unit={units.tvoc} digits={0} icon={Activity} hint={t("metrics.tvocHint")} />
      </div>
    </section>
  );
}

/** Thông tin trạm: trạng thái kết nối, lần nhận gần nhất, môi trường đặt trạm. */
function StationInfo({ station }: { station: StationDetail }) {
  const { t } = useTranslation();
  const { freshness } = station;
  return (
    <section className="card device" aria-label={t("overview.infoLabel")}>
      <h2 className="card__title">{t("overview.infoTitle")}</h2>
      <dl className="device__list">
        <div>
          <dt>{t("overview.connection")}</dt>
          {station.is_simulated ? (
            <dd>{t("overview.simNoDevice")}</dd>
          ) : (
            <dd className={station.online ? "text-ok" : "text-warn"}>
              <span className={`dot ${station.online ? "dot--ok" : "dot--warn"}`} aria-hidden="true" />
              {station.online ? t("overview.receiving") : t("common.offline")}
            </dd>
          )}
        </div>
        <div>
          <dt>{t("overview.lastReceived")}</dt>
          <dd>
            {formatDateTime(freshness.last_received_at)}
            <small>{formatAge(freshness.age_s)}</small>
          </dd>
        </div>
        <div>
          <dt>{t("overview.district")}</dt>
          <dd>{station.district ?? "—"}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Biểu đồ 24 giờ theo giờ: AQI giờ nối dự báo (nét đứt, mốc độ tin cậy thấp mờ hơn), bụi mịn, nhiệt độ – độ ẩm. */
function DayCharts({
  series,
  forecast,
  levels,
  station,
}: {
  series: Series | undefined;
  forecast: ForecastOut | undefined;
  levels: AqiLevel[] | undefined;
  station: StationDetail;
}) {
  const { t, i18n: { language } } = useTranslation();
  // `language` trong deps: tên chuỗi biểu đồ theo ngôn ngữ, đổi ngôn ngữ thì dựng lại
  const charts = useMemo(() => (series ? buildCharts(series, forecast, levels) : null), [series, forecast, levels, language]);
  if (!charts) return null;
  const empty = t("overview.chartsEmpty");
  return (
    <section className="section" aria-labelledby="charts-title">
      <header className="section__head">
        <h2 id="charts-title">{t("overview.chartsTitle")}</h2>
        <p className="section__sub">
          {t("overview.chartsSub")}
          {charts.hasForecast && t("overview.chartsSubForecast", { hours: CHART_FORECAST_HOURS })}
        </p>
      </header>
      <div className="charts">
        <article className="panel panel--wide">
          <h3 className="panel__title">{charts.hasForecast ? t("overview.aqiChartForecast") : t("overview.aqiChart")}</h3>
          <SeriesChart title={t("overview.aqiChartTitle", { name: station.name })} series={charts.aqi} emptyText={empty} />
        </article>
        <article className="panel">
          <h3 className="panel__title">{t("overview.dustChart")}</h3>
          <SeriesChart title={t("overview.dustTitle")} series={charts.pm} emptyText={empty} />
        </article>
        <article className="panel">
          <h3 className="panel__title">{t("overview.climateChart")}</h3>
          <SeriesChart title={t("overview.climateChart")} series={charts.climate} emptyText={empty} />
        </article>
      </div>
    </section>
  );
}

const pts = (s: Series, key: "aqi" | "pm25" | "pm10" | "temperature" | "humidity"): [number, number | null][] =>
  s.time.map((t, i) => [Date.parse(t), s[key]?.[i] ?? null]);

/**
 * Dữ liệu biểu đồ. Dự báo bắt đầu ở `input_hour`: nối với AQI giờ tại `input_hour` nếu giờ đó có dữ liệu (không nối
 * qua khoảng thiếu); mốc độ tin cậy thấp tách thành chuỗi "xu hướng" vẽ mờ. Tooltip ghi sai số tham khảo.
 */
export function buildCharts(s: Series, forecast: ForecastOut | undefined, levels: AqiLevel[] | undefined) {
  const history = pts(s, "aqi");
  const colorOf = (v: number) => levelByValue(levels, v)?.color;
  const aqi: ChartSeries[] = [{ name: i18n.t("overview.seriesAqi"), unit: "", color: "#64748B", axis: 0, digits: 0, points: history, colorOf }];
  const f = forecast?.forecast;
  const items = (f?.items ?? []).filter((i) => i.horizon_h <= CHART_FORECAST_HOURS);
  if (f && items.length) {
    const start = Date.parse(f.input_hour);
    const anchor = history.find(([t]) => t === start);
    const head: [number, number | null][] = anchor && anchor[1] !== null ? [anchor] : [];
    const notes = new Map(items.map((i) => [Date.parse(i.target_time), errorText(i) ?? undefined]));
    const noteOf = (t: number) => notes.get(t);
    const reliable = items.filter((i) => i.confidence !== "low");
    const low = items.filter((i) => i.confidence === "low");
    const toPts = (list: typeof items): [number, number | null][] => list.map((i) => [Date.parse(i.target_time), i.aqi]);
    if (reliable.length) {
      aqi.push({ name: i18n.t("overview.seriesForecast"), unit: "", color: "#2563EB", axis: 0, digits: 0, points: [...head, ...toPts(reliable)], colorOf, dashed: true, noteOf, summary: false });
    }
    if (low.length) {
      const join = reliable.length ? toPts(reliable).slice(-1) : head;
      aqi.push({ name: i18n.t("overview.seriesTrend"), unit: "", color: "#2563EB", axis: 0, digits: 0, points: [...join, ...toPts(low)], dashed: true, faded: true, noteOf, summary: false });
    }
  }
  return {
    hasForecast: aqi.length > 1,
    aqi,
    pm: [
      { name: "PM2.5", unit: s.units.pm25 ?? "µg/m³", color: "#1D4ED8", axis: 0 as const, digits: 1, points: pts(s, "pm25") },
      { name: "PM10", unit: s.units.pm10 ?? "µg/m³", color: "#0E7490", axis: 0 as const, digits: 1, points: pts(s, "pm10") },
    ],
    climate: [
      { name: i18n.t("common.temperature"), unit: s.units.temperature ?? "°C", color: "#DC2626", axis: 0 as const, digits: 1, points: pts(s, "temperature") },
      { name: i18n.t("common.humidity"), unit: s.units.humidity ?? "%", color: "#0369A1", axis: 1 as const, digits: 1, points: pts(s, "humidity") },
    ],
  };
}

/** Khung xương khi đang tải lần đầu, giữ chỗ để bố cục không nhảy. */
function LoadingSkeleton() {
  return (
    <div className="overview" aria-busy="true" aria-label={i18n.t("common.loading")}>
      <div className="ov-grid">
        <div className="skeleton skeleton--hero" />
        <div className="skeleton skeleton--hero" />
      </div>
      <div className="metrics">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="skeleton skeleton--metric" />
        ))}
      </div>
      <div className="skeleton skeleton--chart" />
    </div>
  );
}
