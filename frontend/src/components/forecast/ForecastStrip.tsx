import { ChevronDown, ChevronUp, Hourglass } from "lucide-react";
import { useId, useState } from "react";
import type { AqiLevel, Confidence, ForecastItem, ForecastOut } from "@/api/publicTypes";
import { levelByKey } from "@/lib/aqi";
import { EMPTY, formatDateTime, formatDayHour, formatNumber } from "@/lib/format";

export const HIGHLIGHT_HORIZONS = [3, 6, 12, 24]; // thẻ nổi bật (backend_design 12.3 F1)

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: "Độ tin cậy cao",
  medium: "Độ tin cậy trung bình",
  low: "Xu hướng, độ tin cậy thấp",
};

/** "sai số trung bình khoảng ±17" — sai số tham khảo (MAE), không phải khoảng tin cậy (§8.6). */
export function errorText(item: ForecastItem): string | null {
  return item.typical_error == null ? null : `Sai số trung bình khoảng ±${formatNumber(item.typical_error, 0)}`;
}

/**
 * Dự báo AQI theo trạng thái backend (11.5, R23): `ok` → các mốc tương lai; `stale` → nhãn "Dự báo từ X giờ trước";
 * không có dự báo → thông điệp của backend, thiếu lịch sử thì kèm tiến độ đủ dữ liệu.
 */
export function ForecastStrip({ data, levels }: { data: ForecastOut; levels: AqiLevel[] | undefined }) {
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
        <h2 id="forecast-title" className="card__title">Dự báo AQI</h2>
        <p className="forecast__message">
          <Hourglass size={18} aria-hidden="true" /> {data.message ?? "Chưa có dự báo cho trạm này."}
        </p>
        {have !== null && readiness?.required_hours && (
          <div className="forecast__progress">
            <progress max={readiness.required_hours} value={have} aria-label="Tiến độ đủ dữ liệu cho dự báo" />
            <small>
              Đã có {have}/{readiness.required_hours} giờ dữ liệu liên tục
              {readiness.eta_hours != null && ` · còn khoảng ${readiness.eta_hours} giờ`}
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
          <h2 id="forecast-title" className="card__title">Dự báo AQI</h2>
          <p className="card__sub">
            Từ dữ liệu giờ {formatDayHour(Date.parse(f.input_hour))} · phát hành {formatDateTime(f.issued_at)}
          </p>
        </div>
        <div className="forecast__tags">
          {data.status === "stale" && data.freshness.age_hours != null && (
            <span className="tag tag--pending">Dự báo từ {data.freshness.age_hours} giờ trước</span>
          )}
          {f.issue_kind === "late" && <span className="tag tag--muted">Dự báo phát hành muộn</span>}
        </div>
      </header>

      <ol className="forecast__cards">
        {cards.map((item) => (
          <ForecastCard key={item.horizon_h} item={item} level={levelByKey(levels, item.level)} />
        ))}
      </ol>
      <p className="forecast__note">Sai số tham khảo là sai số trung bình (MAE) đã gặp, không phải khoảng tin cậy.</p>

      <button type="button" className="btn btn--ghost" aria-expanded={expanded} aria-controls={tableId} onClick={() => setExpanded((v) => !v)}>
        {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        {expanded ? "Thu gọn" : `Xem đủ ${f.items.length} mốc`}
      </button>
      {expanded && (
        <div className="table-wrap" id={tableId}>
          <table className="table">
            <caption className="sr-only">Dự báo AQI theo từng mốc</caption>
            <thead>
              <tr>
                <th scope="col">Mốc</th>
                <th scope="col">Thời điểm</th>
                <th scope="col">AQI</th>
                <th scope="col">Mức</th>
                <th scope="col">Độ tin cậy</th>
                <th scope="col">Sai số tham khảo</th>
              </tr>
            </thead>
            <tbody>
              {f.items.map((item) => {
                const level = levelByKey(levels, item.level);
                return (
                  <tr key={item.horizon_h} className={item.confidence === "low" ? "row--low" : undefined}>
                    <td>+{item.horizon_h} giờ</td>
                    <td>{formatDayHour(Date.parse(item.target_time))}</td>
                    <td>
                      <span className="aqi-chip" style={level ? { background: level.color, color: level.text_color } : undefined}>
                        {item.aqi ?? EMPTY}
                      </span>
                    </td>
                    <td>{level?.label ?? EMPTY}</td>
                    <td>{CONFIDENCE_LABEL[item.confidence]}</td>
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
  return (
    <li className={`forecast-card ${item.confidence === "low" ? "forecast-card--low" : ""}`}>
      <p className="forecast-card__when">
        <strong>+{item.horizon_h} giờ</strong>
        <small>{formatDayHour(Date.parse(item.target_time))}</small>
      </p>
      <p className="forecast-card__aqi" style={level ? { background: level.color, color: level.text_color } : undefined}>
        <strong>{item.aqi ?? EMPTY}</strong>
        <span>{level?.label ?? "Chưa rõ"}</span>
      </p>
      <p className="forecast-card__meta">
        <span className={`tag tag--conf-${item.confidence}`}>{CONFIDENCE_LABEL[item.confidence]}</span>
        {errorText(item) && <small>{errorText(item)}</small>}
      </p>
    </li>
  );
}
