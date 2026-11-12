import { useQueryClient } from "@tanstack/react-query";
import { MapPinned, RadioTower } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { publicKeys } from "@/api/public";
import type { Resolution, Series, SeriesMetric } from "@/api/publicTypes";
import { ProfileChart } from "@/components/charts/ProfileChart";
import { type ChartSeries, SeriesChart } from "@/components/charts/SeriesChart";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { StationPicker } from "@/components/common/StationPicker";
import { StatusBanner } from "@/components/common/StatusBanner";
import { PageHeader } from "@/components/layout/PageHeader";
import { RefreshControl } from "@/components/layout/RefreshControl";
import { Reveal } from "@/components/motion/Reveal";
import { isNotFound, useProfile, useScale, useSeries, useStations } from "@/hooks/usePublicData";
import { useLive } from "@/hooks/usePublicLive";
import { useStationParam } from "@/hooks/useStationParam";
import { levelByValue } from "@/lib/aqi";
import { EMPTY, formatDateTime, formatNumber } from "@/lib/format";

interface RangeOption {
  key: string;
  label: string;
  hours: number;
  resolutions: Resolution[]; // độ phân giải hợp lệ (giới hạn của backend: thô 2 ngày, 5 phút 7 ngày, giờ 90 ngày)
}

export const RANGES: RangeOption[] = [
  { key: "1h", label: "1 giờ", hours: 1, resolutions: ["raw", "5min"] },
  { key: "6h", label: "6 giờ", hours: 6, resolutions: ["raw", "5min"] },
  { key: "24h", label: "24 giờ", hours: 24, resolutions: ["5min", "raw", "hour"] },
  { key: "7d", label: "7 ngày", hours: 168, resolutions: ["hour", "5min"] },
  { key: "30d", label: "30 ngày", hours: 720, resolutions: ["hour", "day"] },
];
const DEFAULT_RANGE = "24h";
const ALL_RESOLUTIONS: Resolution[] = ["raw", "5min", "hour", "day"];

export const RESOLUTION_LABEL: Record<Resolution, string> = { raw: "Số đo thô", "5min": "5 phút", hour: "Theo giờ", day: "Theo ngày" };

/** Nhãn AQI đúng với độ phân giải: thô là AQI tức thời, không ghi chung "AQI giờ" cho mọi loại. */
export const AQI_LABEL: Record<Resolution, string> = {
  raw: "AQI tức thời",
  "5min": "AQI 5 phút",
  hour: "AQI giờ",
  day: "AQI ngày",
};

const NOTE: Record<Resolution, string> = {
  raw: "Mỗi điểm là một số đo thô tin cậy; AQI là AQI tức thời của từng mẫu.",
  "5min": "Mỗi điểm là trung bình 5 phút (nhãn là cuối khung); AQI tính từ PM trung bình của khung.",
  hour: "Mỗi điểm là trung bình một giờ (nhãn là giờ kết thúc); AQI giờ do backend tính từ PM trung bình giờ.",
  day: "Mỗi điểm là trung bình một ngày theo giờ Việt Nam.",
};

interface Metric {
  key: SeriesMetric;
  label: string;
  color: string;
  digits: number;
}

const METRICS: Metric[] = [
  { key: "aqi", label: "AQI", color: "#64748B", digits: 0 },
  { key: "pm25", label: "PM2.5", color: "#1D4ED8", digits: 1 },
  { key: "pm10", label: "PM10", color: "#0E7490", digits: 1 },
  { key: "temperature", label: "Nhiệt độ", color: "#DC2626", digits: 1 },
  { key: "humidity", label: "Độ ẩm", color: "#0369A1", digits: 1 },
  { key: "co2", label: "eCO₂", color: "#7C3AED", digits: 0 },
  { key: "tvoc", label: "TVOC", color: "#C2410C", digits: 0 },
];
const DEFAULT_HIDDEN = new Set<SeriesMetric>(["co2", "tvoc"]);

/** Thời điểm hiện tại làm tròn xuống 5 phút (khóa cache ổn định trong 5 phút). */
function nowFloor5(): Date {
  const d = new Date();
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(d.getUTCMinutes() - (d.getUTCMinutes() % 5));
  return d;
}

/** "2026-10-29T08:00" (giờ máy người dùng, đúng định dạng input datetime-local) ↔ ISO có múi giờ. */
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** Trung bình, thấp nhất, cao nhất của một chuỗi (bỏ null); không có giá trị thì null. */
export function stats(values: (number | null)[]): { avg: number; min: number; max: number; n: number } | null {
  const v = values.filter((x): x is number => x !== null);
  if (v.length === 0) return null;
  return { avg: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v), n: v.length };
}

/**
 * Trang Lịch sử: chọn trạm (`?station=`), khoảng thời gian (có sẵn hoặc tự chọn), độ phân giải và các thông số; thẻ
 * thống kê; biểu đồ AQI, bụi mịn, khí, nhiệt độ – độ ẩm có kéo chọn đoạn. Khoảng quá dài → gợi ý chọn lại.
 */
export function HistoryPage() {
  const live = useLive();
  const client = useQueryClient();
  const { code: param, select } = useStationParam();
  const [params, setParams] = useSearchParams();
  const stations = useStations();
  const scale = useScale();
  const list = stations.data?.items ?? [];
  const code = param ?? list[0]?.id ?? null;

  const rangeKey = params.get("range") ?? DEFAULT_RANGE;
  const preset = RANGES.find((r) => r.key === rangeKey) ?? null;
  const custom = rangeKey === "custom";
  const allowed = preset?.resolutions ?? ALL_RESOLUTIONS;
  const resParam = params.get("res") as Resolution | null;
  const resolution: Resolution = resParam && allowed.includes(resParam) ? resParam : (preset ?? RANGES[2]).resolutions[0];
  const [hidden, setHidden] = useState<Set<SeriesMetric>>(DEFAULT_HIDDEN);

  const end = nowFloor5();
  const [customFrom, setCustomFrom] = useState(() => toLocalInput(new Date(end.getTime() - 48 * 3600_000)));
  const [customTo, setCustomTo] = useState(() => toLocalInput(end));
  const from = custom ? new Date(customFrom).toISOString() : new Date(end.getTime() - (preset ?? RANGES[2]).hours * 3600_000).toISOString();
  const to = custom ? new Date(customTo).toISOString() : end.toISOString();

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  const query = { metrics: METRICS.map((m) => m.key), resolution, from, to };
  const series = useSeries(code, query);
  const data = series.data;
  const rangeError = series.error instanceof ApiError && series.error.code === "RANGE_TOO_LARGE" ? series.error : null;

  const toggle = (key: SeriesMetric) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const header = (
    <PageHeader
      eyebrow="Lịch sử"
      title="Lịch sử chất lượng không khí"
      subtitle={code ? `${list.find((s) => s.id === code)?.name ?? "Trạm"} (${code})` : "Dữ liệu đã lưu của các trạm"}
      actions={
        <RefreshControl
          lastSuccessAt={series.dataUpdatedAt ? new Date(series.dataUpdatedAt) : null}
          loading={series.isFetching}
          onRefresh={() => void client.invalidateQueries({ queryKey: code ? publicKeys.stationAll(code) : publicKeys.all })}
          status={live.status}
        />
      }
    />
  );

  if (stations.isError && !stations.data) {
    return (
      <>
        {header}
        <ErrorState message={stations.error.message} onRetry={() => void stations.refetch()} />
      </>
    );
  }
  if (stations.isPending) {
    return (
      <>
        {header}
        <div className="skeleton skeleton--chart" aria-busy="true" aria-label="Đang tải dữ liệu" />
      </>
    );
  }
  if (list.length === 0) {
    return (
      <>
        {header}
        <EmptyState icon={RadioTower} title="Chưa có trạm hoạt động">
          Lịch sử xuất hiện khi trạm được duyệt và có dữ liệu.
        </EmptyState>
      </>
    );
  }
  if (series.isError && isNotFound(series.error)) {
    return (
      <>
        {header}
        <EmptyState icon={MapPinned} title={`Không tìm thấy trạm ${code}`} action={<StationPicker stations={list} value={null} onChange={select} />}>
          Trạm không tồn tại hoặc không còn được công khai. Hãy chọn một trạm trong danh sách.
        </EmptyState>
      </>
    );
  }

  return (
    <main className="overview">
      {header}

      <Reveal order={0}>
      <section className="card filters" aria-label="Bộ lọc">
        <StationPicker stations={list} value={code} onChange={select} />
        <div className="field">
          <span id="range-label">Khoảng thời gian</span>
          <div className="segmented" role="group" aria-labelledby="range-label">
            {RANGES.map((r) => (
              <button key={r.key} type="button" aria-pressed={rangeKey === r.key} onClick={() => update({ range: r.key, res: null })}>
                {r.label}
              </button>
            ))}
            <button type="button" aria-pressed={custom} onClick={() => update({ range: "custom" })}>
              Tùy chọn
            </button>
          </div>
        </div>
        {custom && (
          <div className="field field--row">
            <label className="field">
              <span>Từ</span>
              <input type="datetime-local" value={customFrom} max={customTo} onChange={(e) => e.target.value && setCustomFrom(e.target.value)} />
            </label>
            <label className="field">
              <span>Đến</span>
              <input type="datetime-local" value={customTo} min={customFrom} onChange={(e) => e.target.value && setCustomTo(e.target.value)} />
            </label>
          </div>
        )}
        <div className="field">
          <span id="res-label">Độ phân giải</span>
          <div className="segmented" role="group" aria-labelledby="res-label">
            {allowed.map((r) => (
              <button key={r} type="button" aria-pressed={resolution === r} onClick={() => update({ res: r })}>
                {RESOLUTION_LABEL[r]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span id="metrics-label">Thông số</span>
          <div className="chips" role="group" aria-labelledby="metrics-label">
            {METRICS.map((m) => (
              <button key={m.key} type="button" className="chip" aria-pressed={!hidden.has(m.key)} onClick={() => toggle(m.key)}>
                <span className="chip__dot" style={{ background: m.color }} aria-hidden="true" />
                {m.key === "aqi" ? AQI_LABEL[resolution] : m.label}
              </button>
            ))}
          </div>
        </div>
      </section>
      </Reveal>

      {rangeError && (
        <StatusBanner tone="warning" title="Khoảng thời gian quá dài">
          {rangeError.message} Hãy chọn khoảng ngắn hơn hoặc độ phân giải {resolution === "raw" ? "5 phút hoặc theo giờ" : "theo giờ hoặc theo ngày"}.
        </StatusBanner>
      )}
      {series.isError && !rangeError && <ErrorState message={series.error.message} onRetry={() => void series.refetch()} />}
      {series.isRefetchError && !rangeError && (
        <StatusBanner tone="offline" title="Mất kết nối tới máy chủ">
          Đang hiển thị dữ liệu tải lúc {formatDateTime(new Date(series.dataUpdatedAt))}; tự thử lại.
        </StatusBanner>
      )}
      {series.isPending && <div className="skeleton skeleton--chart" aria-busy="true" aria-label="Đang tải dữ liệu" />}
      {data && !rangeError && (
        <Reveal order={1} className="overview">
          <HistoryBody data={data} hidden={hidden} levels={scale.data?.items} />
        </Reveal>
      )}
      {code && (
        <Reveal order={2}>
          <ProfileSection code={code} name={list.find((s) => s.id === code)?.name ?? code} levels={scale.data?.items} />
        </Reveal>
      )}
    </main>
  );
}

const PROFILE_DAYS = [7, 30, 90] as const;

/** Chu kỳ ngày: giờ nào trong ngày thường ô nhiễm nhất ở trạm, tính trên 7/30/90 ngày gần nhất. */
function ProfileSection({ code, name, levels }: { code: string; name: string; levels: Parameters<typeof levelByValue>[0] }) {
  const [days, setDays] = useState<(typeof PROFILE_DAYS)[number]>(30);
  const profile = useProfile(code, days);
  const title = `AQI trung bình theo giờ trong ngày tại ${name}`;
  return (
    <section className="panel" aria-labelledby="profile-title">
      <header className="section__head--row">
        <div>
          <h2 id="profile-title" className="panel__title">Giờ nào trong ngày thường ô nhiễm nhất</h2>
          <p className="section__sub">Mỗi cột là trung bình AQI của một giờ trong ngày (giờ kết thúc, giờ Việt Nam) trong {days} ngày gần nhất.</p>
        </div>
        <div className="segmented" role="group" aria-label="Số ngày tính trung bình">
          {PROFILE_DAYS.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} aria-label={`Chu kỳ ngày tính trên ${d} ngày`} onClick={() => setDays(d)}>
              {d} ngày
            </button>
          ))}
        </div>
      </header>
      {profile.isPending && <div className="skeleton skeleton--chart" aria-busy="true" aria-label="Đang tải chu kỳ ngày" />}
      {profile.isError && <ErrorState message={profile.error.message} onRetry={() => void profile.refetch()} />}
      {profile.data && <ProfileChart data={profile.data} levels={levels} title={title} />}
    </section>
  );
}

/** Ghi chú độ phân giải, thẻ thống kê và các biểu đồ của dữ liệu đã tải. */
function HistoryBody({ data, hidden, levels }: { data: Series; hidden: Set<SeriesMetric>; levels: Parameters<typeof levelByValue>[0] }) {
  const visible = METRICS.filter((m) => !hidden.has(m.key));
  const points = useMemo(
    () =>
      Object.fromEntries(
        METRICS.map((m) => [m.key, data.time.map((t, i): [number, number | null] => [Date.parse(t), data[m.key]?.[i] ?? null])]),
      ) as Record<SeriesMetric, [number, number | null][]>,
    [data],
  );
  const unit = (k: SeriesMetric) => (k === "aqi" ? "" : (data.units[k] ?? ""));
  const label = (m: Metric) => (m.key === "aqi" ? AQI_LABEL[data.resolution] : m.label);
  const chart = (keys: SeriesMetric[], axisOf: (k: SeriesMetric) => 0 | 1 = () => 0): ChartSeries[] =>
    visible
      .filter((m) => keys.includes(m.key))
      .map((m) => ({
        name: label(m),
        unit: unit(m.key),
        color: m.color,
        axis: axisOf(m.key),
        digits: m.digits,
        points: points[m.key],
        colorOf: m.key === "aqi" ? (v: number) => levelByValue(levels, v)?.color : undefined,
      }));
  const charts = [
    { id: "aqi", title: AQI_LABEL[data.resolution], series: chart(["aqi"]) },
    { id: "pm", title: "Bụi mịn: so sánh PM2.5 và PM10", series: chart(["pm25", "pm10"]) },
    { id: "gas", title: "Khí: eCO₂ và TVOC", series: chart(["co2", "tvoc"], (k) => (k === "tvoc" ? 1 : 0)) },
    { id: "climate", title: "Nhiệt độ và độ ẩm", series: chart(["temperature", "humidity"], (k) => (k === "humidity" ? 1 : 0)) },
  ].filter((c) => c.series.length > 0);
  const withData = data.time.filter((_, i) => METRICS.some((m) => data[m.key]?.[i] != null)).length;

  return (
    <>
      <p className="section__sub">
        {NOTE[data.resolution]} {withData.toLocaleString("vi-VN")} mốc có dữ liệu; mốc thiếu để trống, không nội suy.
      </p>
      {visible.length > 0 && (
        <div className="stats" aria-label="Thống kê trong khoảng đã chọn">
          {visible.map((m) => {
            const st = stats(points[m.key].map(([, v]) => v));
            const level = m.key === "aqi" && st ? levelByValue(levels, Math.round(st.avg)) : null;
            return (
              <article key={m.key} className="stat">
                <h3 className="stat__label">
                  <span className="chip__dot" style={{ background: level?.color ?? m.color }} aria-hidden="true" />
                  {label(m)} trung bình
                </h3>
                <p className="stat__value">
                  {st ? formatNumber(st.avg, m.digits) : EMPTY}
                  {st && unit(m.key) && <small> {unit(m.key)}</small>}
                </p>
                <p className="stat__range">
                  {st ? `Thấp nhất ${formatNumber(st.min, m.digits)} · Cao nhất ${formatNumber(st.max, m.digits)}` : "Không có dữ liệu"}
                </p>
              </article>
            );
          })}
        </div>
      )}
      {charts.map((c) => (
        <article key={c.id} className="panel">
          <h2 className="panel__title">{c.title}</h2>
          <SeriesChart title={c.title} series={c.series} zoom emptyText="Chưa có dữ liệu trong khoảng đã chọn" />
        </article>
      ))}
      {charts.length === 0 && (
        <EmptyState icon={RadioTower} title="Chưa chọn thông số nào">
          Bật ít nhất một thông số ở bộ lọc phía trên để xem biểu đồ.
        </EmptyState>
      )}
    </>
  );
}
