import { ChevronDown, ChevronUp, Hourglass } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import type { AqiLevel, Confidence, ForecastItem, ForecastOut } from "@/api/publicTypes";
import { levelByKey } from "@/lib/aqi";
import { EMPTY, formatDateTime, formatDayHour, formatNumber } from "@/lib/format";

export const HIGHLIGHT_HORIZONS = [3, 6, 12, 24]; // thẻ nổi bật (backend_design 12.3 F1)

/** Nhãn độ tin cậy theo ngôn ngữ đang chọn. */
export const confidenceLabel = (c: Confidence): string => i18n.t(`forecast.confidence.${c}`);

/** "sai số trung bình khoảng ±17" — sai số tham khảo (MAE), không phải khoảng tin cậy (§8.6). */
export function errorText(item: ForecastItem): string | null {
  return item.typical_error == null ? null : i18n.t("forecast.error", { value: formatNumber(item.typical_error, 0) });
}

/**
 * Dự báo AQI theo trạng thái backend (11.5, R23): `ok` → các mốc tương lai; `stale` → nhãn "Dự báo từ X giờ trước";
 * không có dự báo → thông điệp của backend, thiếu lịch sử thì kèm tiến độ đủ dữ liệu.
 */
export function ForecastStrip({ data, levels }: { data: ForecastOut; levels: AqiLevel[] | undefined }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const tableId = useId();
  const f = data.forecast;

  if (!f || f.items.length === 0) {
    const readiness = data.latest_attempt?.readiness;
    const have = readiness?.required_hours != null && readiness.missing_hours != null
      ? Math.max(0, readiness.required_hours - readiness.missing_hours)
      : null;
    return (
      <section className="card forecast" aria-labelledby="forecast-title">
        <h2 id="forecast-title" className="card__title">{t("forecast.title")}</h2>
        <p className="forecast__message">
          <Hourglass size={18} aria-hidden="true" /> {data.message ?? t("forecast.none")}
        </p>
        {have !== null && readiness?.required_hours && (
          <div className="forecast__progress">
            <progress max={readiness.required_hours} value={have} aria-label={t("forecast.readinessLabel")} />
            <small>
              {t("forecast.readiness", { have, need: readiness.required_hours })}
              {readiness.eta_hours != null && t("forecast.eta", { hours: readiness.eta_hours })}
            </small>
          </div>
        )}
      </section>
    );
  }

  const highlights = HIGHLIGHT_HORIZONS.map((h) => f.items.find((i) => i.horizon_h === h)).filter(
    (i): i is ForecastItem => Boolean(i),
  );
  const cards = highlights.length ? highlights : f.items.slice(0, 4);

  return (
    <section className="card forecast" aria-labelledby="forecast-title">
      <header className="forecast__head">
        <div>
          <h2 id="forecast-title" className="card__title">{t("forecast.title")}</h2>
          <p className="card__sub">
            {t("forecast.issued", { input: formatDayHour(Date.parse(f.input_hour)), issued: formatDateTime(f.issued_at) })}
          </p>
        </div>
        <div className="forecast__tags">
          {data.status === "stale" && data.freshness.age_hours != null && (
            <span className="tag tag--pending">{t("forecast.staleTag", { hours: data.freshness.age_hours })}</span>
          )}
          {f.issue_kind === "late" && <span className="tag tag--muted">{t("forecast.lateTag")}</span>}
        </div>
      </header>

      <ol className="forecast__cards">
        {cards.map((item) => (
          <ForecastCard key={item.horizon_h} item={item} level={levelByKey(levels, item.level)} />
        ))}
      </ol>
      <p className="forecast__note">{t("forecast.note")}</p>

      <button type="button" className="btn btn--ghost" aria-expanded={expanded} aria-controls={tableId} onClick={() => setExpanded((v) => !v)}>
        {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        {expanded ? t("forecast.collapse") : t("forecast.expand", { count: f.items.length })}
      </button>
      {expanded && (
        <div className="table-wrap" id={tableId}>
          <table className="table">
            <caption className="sr-only">{t("forecast.tableCaption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("forecast.colHorizon")}</th>
                <th scope="col">{t("forecast.colTime")}</th>
                <th scope="col">AQI</th>
                <th scope="col">{t("forecast.colLevel")}</th>
                <th scope="col">{t("forecast.colConfidence")}</th>
                <th scope="col">{t("forecast.colError")}</th>
              </tr>
            </thead>
            <tbody>
              {f.items.map((item) => {
                const level = levelByKey(levels, item.level);
                return (
                  <tr key={item.horizon_h} className={item.confidence === "low" ? "row--low" : undefined}>
                    <td>{t("forecast.horizon", { hours: item.horizon_h })}</td>
                    <td>{formatDayHour(Date.parse(item.target_time))}</td>
                    <td>
                      <span className="aqi-chip" style={level ? { background: level.color, color: level.text_color } : undefined}>
                        {item.aqi ?? EMPTY}
                      </span>
                    </td>
                    <td>{level?.label ?? EMPTY}</td>
                    <td>{confidenceLabel(item.confidence)}</td>
                    <td>{item.typical_error == null ? EMPTY : `±${formatNumber(item.typical_error, 0)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Một mốc nổi bật: +N giờ, thời điểm, AQI và mức, độ tin cậy, sai số tham khảo. */
function ForecastCard({ item, level }: { item: ForecastItem; level: AqiLevel | null }) {
  const { t } = useTranslation();
  return (
    <li className={`forecast-card ${item.confidence === "low" ? "forecast-card--low" : ""}`}>
      <p className="forecast-card__when">
        <strong>{t("forecast.horizon", { hours: item.horizon_h })}</strong>
        <small>{formatDayHour(Date.parse(item.target_time))}</small>
      </p>
      <p className="forecast-card__aqi" style={level ? { background: level.color, color: level.text_color } : undefined}>
        <strong>{item.aqi ?? EMPTY}</strong>
        <span>{level?.label ?? t("forecast.unknown")}</span>
      </p>
      <p className="forecast-card__meta">
        <span className={`tag tag--conf-${item.confidence}`}>{confidenceLabel(item.confidence)}</span>
        {errorText(item) && <small>{errorText(item)}</small>}
      </p>
    </li>
  );
}
