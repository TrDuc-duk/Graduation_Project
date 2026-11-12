import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Cloud, CloudFog, Droplets, MapPinned, RadioTower, Thermometer, Wind } from "lucide-react";
import { useMemo } from "react";
import { fetchOverview, publicKeys } from "@/api/public";
import type { AqiLevel, ForecastOut, LatestOut, Series, StationDetail } from "@/api/publicTypes";
import { AqiAlert } from "@/components/aqi/AqiAlert";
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
import { WeatherCard } from "@/components/weather/WeatherCard";
import { isNotFound, useForecast, useScale, useSeries, useStation, useStations, useWeather } from "@/hooks/usePublicData";
import { useLive } from "@/hooks/usePublicLive";
import { useStationParam } from "@/hooks/useStationParam";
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
    <PageHeader eyebrow="Tổng quan" title="Chất lượng không khí" subtitle={subtitle} actions={refreshControl} />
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
        <EmptyState icon={RadioTower} title="Chưa có trạm hoạt động">
          Trạm xuất hiện khi được duyệt và có tọa độ. Trang sẽ tự cập nhật.
        </EmptyState>
      </>
    );
  }
  if (!code || (station.isError && isNotFound(station.error))) {
    // Không tự nhảy sang trạm khác: người dùng chọn rõ trạm muốn xem
    const title = legacyNode
      ? "Liên kết cũ không còn dùng được"
      : param
        ? `Không tìm thấy trạm ${param}`
        : invalid
          ? "Mã trạm không hợp lệ"
          : "Chọn một trạm";
    return (
      <>
        {header()}
        <EmptyState icon={MapPinned} title={title} action={<StationPicker stations={list} value={null} onChange={select} />}>
          {legacyNode
            ? "Liên kết này dùng mã nội bộ của thiết bị. Hãy chọn trạm theo tên hoặc mã trạm (vd ST001)."
            : "Trạm không tồn tại hoặc không còn được công khai. Hãy chọn một trạm trong danh sách."}
        </EmptyState>
      </>
    );
  }
  if (station.isError || !station.data) {
    return (
      <>
        {header()}
        {picker}
        <ErrorState message={station.error?.message ?? "Không tải được dữ liệu trạm"} onRetry={() => void station.refetch()} />
      </>
    );
  }

  const st = station.data;
  const aqi = getStationAqi(st, levels);
  const level = aqi.level;
  return (
    <main className="overview">
      <section className="ov-hero" style={{ "--lvl-soft": level?.soft ?? "var(--surface-muted)" } as React.CSSProperties}>
        <div className="ov-hero__text">
          <p className="ov-hero__crumbs">
            Trạm quan trắc / {st.district ?? "—"} / <strong>{st.id}</strong>
            {st.is_simulated && <span className="tag tag--sim">Mô phỏng</span>}
          </p>
          <h1>Chất lượng không khí tại {st.name}</h1>
          <p className="ov-hero__sub">
            {aqi.source === "instant" ? "AQI tức thời theo số đo mới nhất · đang chờ AQI giờ" : "AQI Mỹ theo giờ là chỉ số chính"}
            {st.latest && ` · số đo mới nhất ${formatDateTime(st.latest.measured_at)}`}
          </p>
          <div className="ov-hero__actions">{refreshControl}</div>
        </div>
        <AqiCard station={st} aqi={aqi} units={st.units} />
      </section>

      {picker}

      <AqiToast station={st.id} stationName={st.name} level={levelByKey(levels, st.hourly?.level)} />
      <div className="banners" aria-live="polite">
        <Banners station={st} offline={station.isRefetchError} lastSuccessAt={updatedAt} />
        <AqiAlert level={level} source={aqi.source} />
      </div>

      <Reveal order={0}>
        <div className="ov-grid">
          <Metrics latest={st.latest} units={st.units} />
          <div className="ov-side">
            <WeatherCard weather={weather.data} />
            <StationInfo station={st} />
          </div>
        </div>
      </Reveal>

      {forecast.data && (
        <Reveal order={1}>
          <ForecastStrip data={forecast.data} levels={levels} />
        </Reveal>
      )}
      {forecast.isError && (
        <StatusBanner tone="warning" title="Không tải được dự báo">
          {forecast.error.message}
        </StatusBanner>
      )}

      <WhoBand pm25={st.latest?.pm25} />

      <Reveal order={2} className="ov-grid ov-grid--even">
        <HealthAdvice level={level} stale={isOffline(st)} source={aqi.source} />
        {levels && (
          <section className="card" aria-labelledby="scale-title">
            <h2 id="scale-title" className="card__title">Thang AQI Mỹ</h2>
            <p className="card__sub">6 mức của US EPA</p>
            <AqiScale levels={levels} current={level} vertical />
          </section>
        )}
      </Reveal>

      <Reveal order={3}>
        <RankingCard current={st.id} levels={levels} onSelect={select} />
      </Reveal>

      <Reveal order={4}>
        <DayCharts series={series.data} forecast={forecast.data} levels={levels} station={st} />
      </Reveal>
    </main>
  );
}

/** Dải trạng thái: mất kết nối máy chủ, trạm mất kết nối (số liệu cũ), chưa có số đo, trạm mô phỏng. */
function Banners({ station, offline, lastSuccessAt }: { station: StationDetail; offline: boolean; lastSuccessAt: Date | null }) {
  const { freshness, latest } = station;
  return (
    <>
      {offline && (
        <StatusBanner tone="offline" title="Mất kết nối tới máy chủ">
          Đang hiển thị dữ liệu tải lúc {lastSuccessAt ? formatDateTime(lastSuccessAt) : "—"}; tự thử lại.
        </StatusBanner>
      )}
      {isOffline(station) && latest && (
        <StatusBanner tone="warning" title="Trạm mất kết nối">
          Cập nhật lần cuối {formatDateTime(freshness.last_received_at ?? latest.measured_at)} ({formatAge(freshness.age_s)}).
          Các giá trị bên dưới là số đo cuối cùng.
        </StatusBanner>
      )}
      {!latest && (
        <StatusBanner tone="info" title="Chưa có số đo">
          {station.is_simulated
            ? "Trạm mô phỏng chỉ có dữ liệu theo giờ (nạp từ bộ dữ liệu), không có số đo tức thời."
            : "Trạm chưa có số đo tin cậy nào."}
        </StatusBanner>
      )}
      {station.is_simulated && (
        <StatusBanner tone="info" title="Trạm mô phỏng">
          Dữ liệu của trạm này được nạp từ bộ dữ liệu mẫu để thử dự báo, không phải số đo thật.
        </StatusBanner>
      )}
    </>
  );
}

/** Các thẻ thông số của số đo tin cậy mới nhất; "—" là cảm biến không có số đo hợp lệ. */
function Metrics({ latest, units }: { latest: LatestOut | null; units: Record<string, string> }) {
  return (
    <section className="card" aria-labelledby="metrics-title">
      <h2 id="metrics-title" className="card__title">Các thông số đo</h2>
      <p className="card__sub">Số đo mới nhất · "—" là cảm biến không có số đo hợp lệ</p>
      <div className="metrics">
        <MetricCard label="PM2.5" value={latest?.pm25} unit={units.pm25} icon={CloudFog} hint="Hạt mịn (≤ 2,5 µm)" />
        <MetricCard label="PM10" value={latest?.pm10} unit={units.pm10} icon={Cloud} hint="Hạt lớn (≤ 10 µm)" />
        <MetricCard label="Nhiệt độ" value={latest?.temperature} unit={units.temperature} icon={Thermometer} hint="Không khí" />
        <MetricCard label="Độ ẩm" value={latest?.humidity} unit={units.humidity} icon={Droplets} hint="Độ ẩm tương đối" />
      </div>
      <div className="metrics metrics--minor">
        <MetricCard minor label="eCO₂" value={latest?.co2} unit={units.co2} digits={0} icon={Wind} hint="CO₂ tương đương" />
        <MetricCard minor label="TVOC" value={latest?.tvoc} unit={units.tvoc} digits={0} icon={Activity} hint="Hợp chất hữu cơ bay hơi" />
      </div>
    </section>
  );
}

/** Thông tin trạm: trạng thái kết nối, lần nhận gần nhất, môi trường đặt trạm. */
function StationInfo({ station }: { station: StationDetail }) {
  const { freshness } = station;
  return (
    <section className="card device" aria-label="Thông tin trạm">
      <h2 className="card__title">Trạm</h2>
      <dl className="device__list">
        <div>
          <dt>Kết nối</dt>
          {station.is_simulated ? (
            <dd>Trạm mô phỏng (không có thiết bị)</dd>
          ) : (
            <dd className={station.online ? "text-ok" : "text-warn"}>
              <span className={`dot ${station.online ? "dot--ok" : "dot--warn"}`} aria-hidden="true" />
              {station.online ? "Đang nhận dữ liệu" : "Mất kết nối"}
            </dd>
          )}
        </div>
        <div>
          <dt>Nhận gần nhất</dt>
          <dd>
            {formatDateTime(freshness.last_received_at)}
            <small>{formatAge(freshness.age_s)}</small>
          </dd>
        </div>
        <div>
          <dt>Khu vực</dt>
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
  const charts = useMemo(() => (series ? buildCharts(series, forecast, levels) : null), [series, forecast, levels]);
  if (!charts) return null;
  const empty = "Chưa có dữ liệu giờ trong 24 giờ qua";
  return (
    <section className="section" aria-labelledby="charts-title">
      <header className="section__head">
        <h2 id="charts-title">24 giờ qua và dự báo</h2>
        <p className="section__sub">
          Mỗi điểm là trung bình một giờ (nhãn là giờ kết thúc); giờ thiếu dữ liệu để trống.
          {charts.hasForecast && ` Dự báo nét đứt, tới +${CHART_FORECAST_HOURS} giờ.`}
        </p>
      </header>
      <div className="charts">
        <article className="panel panel--wide">
          <h3 className="panel__title">AQI giờ {charts.hasForecast && "và dự báo"}</h3>
          <SeriesChart title={`AQI giờ tại ${station.name}`} series={charts.aqi} emptyText={empty} />
        </article>
        <article className="panel">
          <h3 className="panel__title">Bụi mịn PM2.5 / PM10</h3>
          <SeriesChart title="Bụi mịn" series={charts.pm} emptyText={empty} />
        </article>
        <article className="panel">
          <h3 className="panel__title">Nhiệt độ và độ ẩm</h3>
          <SeriesChart title="Nhiệt độ và độ ẩm" series={charts.climate} emptyText={empty} />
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
  const aqi: ChartSeries[] = [{ name: "AQI giờ", unit: "", color: "#64748B", axis: 0, digits: 0, points: history, colorOf }];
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
      aqi.push({ name: "Dự báo", unit: "", color: "#2563EB", axis: 0, digits: 0, points: [...head, ...toPts(reliable)], colorOf, dashed: true, noteOf, summary: false });
    }
    if (low.length) {
      const join = reliable.length ? toPts(reliable).slice(-1) : head;
      aqi.push({ name: "Xu hướng (độ tin cậy thấp)", unit: "", color: "#2563EB", axis: 0, digits: 0, points: [...join, ...toPts(low)], dashed: true, faded: true, noteOf, summary: false });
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
      { name: "Nhiệt độ", unit: s.units.temperature ?? "°C", color: "#DC2626", axis: 0 as const, digits: 1, points: pts(s, "temperature") },
      { name: "Độ ẩm", unit: s.units.humidity ?? "%", color: "#0369A1", axis: 1 as const, digits: 1, points: pts(s, "humidity") },
    ],
  };
}

/** Khung xương khi đang tải lần đầu, giữ chỗ để bố cục không nhảy. */
function LoadingSkeleton() {
  return (
    <div className="overview" aria-busy="true" aria-label="Đang tải dữ liệu">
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
