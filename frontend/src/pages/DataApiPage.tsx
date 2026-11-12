import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Download, RadioTower } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchHourlyData, hourlyDataPath, publicKeys } from "@/api/public";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { StationPicker } from "@/components/common/StationPicker";
import { StatusBanner } from "@/components/common/StatusBanner";
import { PageHeader } from "@/components/layout/PageHeader";
import { Reveal } from "@/components/motion/Reveal";
import { useScale, useStations } from "@/hooks/usePublicData";
import { useStationParam } from "@/hooks/useStationParam";
import { levelByKey } from "@/lib/aqi";
import { formatDateTime, formatNumber } from "@/lib/format";

export const MAX_DAYS = 31; // giới hạn của backend cho mỗi lần gọi
const PREVIEW_ROWS = 24;
const DAY_MS = 86_400_000;

/** Ngày "YYYY-MM-DD" theo giờ Việt Nam, lùi `daysAgo` ngày so với hôm nay. */
export function vnDate(daysAgo = 0, now = Date.now()): string {
  return new Date(now + 7 * 3600_000 - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Khoảng ngày (theo giờ Việt Nam, tính cả ngày cuối) → `from`/`to` của API: 00:00 ngày đầu tới 00:00 ngày sau ngày
 * cuối. Trả `null` nếu ngày đầu sau ngày cuối; `days` để kiểm tra giới hạn 31 ngày trước khi gọi.
 */
export function toRange(fromDay: string, toDay: string): { from: string; to: string; days: number } | null {
  const start = Date.parse(`${fromDay}T00:00:00+07:00`);
  const end = Date.parse(`${toDay}T00:00:00+07:00`) + DAY_MS;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const iso = (ms: number) => `${new Date(ms + 7 * 3600_000).toISOString().slice(0, 10)}T00:00:00+07:00`;
  return { from: iso(start), to: iso(end), days: Math.round((end - start) / DAY_MS) };
}

/**
 * Trang "API dữ liệu" (quyết định 08/11/2026): chọn trạm công khai và khoảng ngày → tải CSV/JSON trung bình giờ đã
 * đóng, kèm đường dẫn API để gọi từ code. Chỉ dữ liệu môi trường theo giờ, không có thông tin thiết bị.
 */
export function DataApiPage() {
  const { t } = useTranslation();
  const stations = useStations();
  const scale = useScale();
  const { code: param, select } = useStationParam();
  const list = stations.data?.items ?? [];
  const code = param ?? list[0]?.id ?? null;
  const [fromDay, setFromDay] = useState(() => vnDate(6));
  const [toDay, setToDay] = useState(() => vnDate(0));
  const range = toRange(fromDay, toDay);
  const tooLong = range !== null && range.days > MAX_DAYS;
  const valid = Boolean(code && range && !tooLong);

  const preview = useQuery({
    queryKey: publicKeys.hourlyData(code ?? "", range?.from ?? "", range?.to ?? ""),
    queryFn: ({ signal }) => fetchHourlyData(code!, range!.from, range!.to, signal),
    enabled: valid,
    staleTime: 60_000,
  });

  const header = <PageHeader eyebrow={t("dataApi.eyebrow")} title={t("dataApi.title")} subtitle={t("dataApi.subtitle")} />;
  if (stations.isError && !stations.data) {
    return (
      <main className="overview">
        {header}
        <ErrorState message={stations.error.message} onRetry={() => void stations.refetch()} />
      </main>
    );
  }
  if (stations.data && list.length === 0) {
    return (
      <main className="overview">
        {header}
        <EmptyState icon={RadioTower} title={t("common.noStations")}>{t("dataApi.noStationsBody")}</EmptyState>
      </main>
    );
  }

  const csvPath = valid ? hourlyDataPath(code!, range!.from, range!.to, "csv") : null;
  const jsonPath = valid ? hourlyDataPath(code!, range!.from, range!.to, "json") : null;
  const absolute = (path: string) => `${window.location.origin}${path}`;
  const items = preview.data?.items ?? [];
  const levels = scale.data?.items;

  return (
    <main className="overview">
      {header}

      <Reveal order={0}>
        <section className="card filters" aria-label={t("dataApi.formLabel")}>
          {list.length > 0 && <StationPicker stations={list} value={code} onChange={select} />}
          <div className="field field--row">
            <label className="field">
              <span>{t("history.from")}</span>
              <input type="date" value={fromDay} max={toDay} onChange={(e) => e.target.value && setFromDay(e.target.value)} />
            </label>
            <label className="field">
              <span>{t("history.to")}</span>
              <input type="date" value={toDay} min={fromDay} max={vnDate(0)} onChange={(e) => e.target.value && setToDay(e.target.value)} />
            </label>
          </div>
          <div className="data-api__actions">
            <a className={`btn btn--primary ${csvPath ? "" : "btn--disabled"}`} href={csvPath ?? undefined} download aria-disabled={!csvPath}>
              <Download size={16} aria-hidden="true" /> {t("dataApi.downloadCsv")}
            </a>
            <a className={`btn btn--ghost ${jsonPath ? "" : "btn--disabled"}`} href={jsonPath ?? undefined} download aria-disabled={!jsonPath}>
              <Download size={16} aria-hidden="true" /> {t("dataApi.downloadJson")}
            </a>
          </div>
        </section>
      </Reveal>

      {!range && <StatusBanner tone="warning" title={t("dataApi.badRange")}>{t("dataApi.badRangeBody")}</StatusBanner>}
      {tooLong && (
        <StatusBanner tone="warning" title={t("history.tooLong")}>
          {t("dataApi.tooLongBody", { max: MAX_DAYS, days: range!.days })}
        </StatusBanner>
      )}

      {csvPath && jsonPath && (
        <Reveal order={1}>
          <section className="card" aria-labelledby="api-link-title">
            <h2 id="api-link-title" className="card__title">{t("dataApi.linkTitle")}</h2>
            <p className="card__sub">{t("dataApi.linkSub")}</p>
            <CodeLine label="JSON" text={absolute(jsonPath)} />
            <CodeLine label="CSV" text={absolute(csvPath)} />
            <CodeLine label="curl" text={`curl -o ${code}.csv "${absolute(csvPath)}"`} />
            <dl className="data-api__notes">
              <div><dt>{t("dataApi.fieldsTitle")}</dt><dd>{t("dataApi.fields")}</dd></div>
              <div><dt>{t("dataApi.limitsTitle")}</dt><dd>{t("dataApi.limits", { max: MAX_DAYS })}</dd></div>
              <div><dt>{t("dataApi.timeTitle")}</dt><dd>{t("dataApi.time")}</dd></div>
            </dl>
          </section>
        </Reveal>
      )}

      {valid && (
        <Reveal order={2}>
          <section className="panel" aria-labelledby="preview-title">
            <h2 id="preview-title" className="panel__title">{t("dataApi.previewTitle")}</h2>
            {preview.isPending && <div className="skeleton skeleton--chart" aria-busy="true" aria-label={t("common.loading")} />}
            {preview.isError && <ErrorState message={preview.error.message} onRetry={() => void preview.refetch()} />}
            {preview.data && (
              <>
                <p className="section__sub">
                  {t("dataApi.previewSub", { count: items.length, shown: Math.min(items.length, PREVIEW_ROWS), name: preview.data.name })}
                </p>
                {items.length > 0 && (
                  <div className="table-wrap">
                    <table className="table">
                      <caption className="sr-only">{t("dataApi.previewTitle")}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{t("dataApi.colHour")}</th>
                          <th scope="col">AQI</th>
                          <th scope="col">{t("forecast.colLevel")}</th>
                          <th scope="col">PM2.5</th>
                          <th scope="col">PM10</th>
                          <th scope="col">{t("common.temperature")}</th>
                          <th scope="col">{t("common.humidity")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.slice(-PREVIEW_ROWS).reverse().map((i) => (
                          <tr key={i.hour_end}>
                            <td>{formatDateTime(i.hour_end)}</td>
                            <td>{formatNumber(i.aqi, 0)}</td>
                            <td>{levelByKey(levels, i.level)?.label ?? "—"}</td>
                            <td>{formatNumber(i.pm25, 2)}</td>
                            <td>{formatNumber(i.pm10, 1)}</td>
                            <td>{formatNumber(i.temperature, 1)}</td>
                            <td>{formatNumber(i.humidity, 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>
        </Reveal>
      )}
    </main>
  );
}

/** Một dòng mã có nút sao chép (clipboard bị chặn thì vẫn chọn được chữ để chép tay). */
function CodeLine({ label, text }: { label: string; text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="code-line">
      <span className="code-line__label">{label}</span>
      <code>{text}</code>
      <button type="button" className="code-line__copy" onClick={() => void copy()} aria-label={t("dataApi.copy", { label })}>
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        <span aria-live="polite">{copied ? t("dataApi.copied") : t("dataApi.copyShort")}</span>
      </button>
    </div>
  );
}
