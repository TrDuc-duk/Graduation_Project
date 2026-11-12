import { useTranslation } from "react-i18next";
import { useState } from "react";
import type { AqiLevel, RankingItem, RankingMetric } from "@/api/publicTypes";
import { useRanking } from "@/hooks/usePublicData";
import { levelByKey } from "@/lib/aqi";
import { formatDateTime, formatNumber } from "@/lib/format";

const METRICS: { key: RankingMetric; label: string }[] = [
  { key: "aqi", label: "AQI" },
  { key: "pm25", label: "PM2.5" },
];

/**
 * Xếp hạng các trạm công khai theo AQI giờ (hoặc PM2.5 giờ) mới nhất, cao trước; trạm mất kết nối hoặc chưa có
 * số liệu giờ xếp cuối. Bấm một dòng để xem trạm đó. Mức AQI ghi bằng chữ cạnh ô màu (không chỉ dựa vào màu).
 */
export function RankingCard({ current, levels, onSelect }: {
  current: string | null;
  levels: AqiLevel[] | undefined;
  onSelect: (code: string) => void;
}) {
  const { t } = useTranslation();
  const [metric, setMetric] = useState<RankingMetric>("aqi");
  const q = useRanking(metric);
  const items = q.data?.items ?? [];
  return (
    <section className="card ranking" aria-labelledby="ranking-title">
      <div className="ranking__head">
        <div>
          <h2 id="ranking-title" className="card__title">{t("ranking.title")}</h2>
          <p className="card__sub">{t("ranking.sub")}</p>
        </div>
        <div className="segmented" role="group" aria-label={t("ranking.sortBy")}>
          {METRICS.map((m) => (
            <button key={m.key} type="button" aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {q.isPending && <p className="card__sub">{t("ranking.loading")}</p>}
      {q.isError && <p className="card__sub">{t("ranking.failed", { message: q.error.message })}</p>}
      {q.data && items.length === 0 && <p className="card__sub">{t("ranking.empty")}</p>}
      {items.length > 0 && (
        <ol className="ranking__list">
          {items.map((item) => (
            <li key={item.id}>
              <RankingRow item={item} metric={metric} level={levelByKey(levels, item.level)} active={item.id === current} onSelect={onSelect} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function RankingRow({ item, metric, level, active, onSelect }: {
  item: RankingItem;
  metric: RankingMetric;
  level: AqiLevel | null;
  active: boolean;
  onSelect: (code: string) => void;
}) {
  const { t } = useTranslation();
  const value = metric === "aqi" ? formatNumber(item.aqi, 0) : formatNumber(item.pm25, 1);
  // Trạm mô phỏng không có thiết bị nên không ghi "Mất kết nối" (giống thẻ Trạm ở Tổng quan)
  const offline = !item.online && !item.is_simulated;
  const status = offline ? t("common.offline") : item.hour_end ? t("ranking.hour", { time: formatDateTime(item.hour_end) }) : t("ranking.noHour");
  return (
    <button type="button" className="ranking__row" aria-current={active ? "true" : undefined} onClick={() => onSelect(item.id)}>
      <span className="ranking__rank">{item.rank}</span>
      <span className="ranking__name">
        <strong>{item.name}</strong>
        <small>
          {item.id}
          {item.district ? ` · ${item.district}` : ""}
          {item.is_simulated ? ` · ${t("common.simulated")}` : ""} · {status}
        </small>
      </span>
      <span className="ranking__value">
        <strong>{value}</strong>
        <small>{metric === "pm25" ? "µg/m³" : level?.label ?? "—"}</small>
      </span>
      <span className="ranking__swatch" style={{ background: level?.color ?? "var(--surface-muted)" }} aria-hidden="true" />
    </button>
  );
}
