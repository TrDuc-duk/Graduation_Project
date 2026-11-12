import { useTranslation } from "react-i18next";
import { HeartPulse } from "lucide-react";
import type { AqiLevel } from "@/api/publicTypes";
import type { StationAqi } from "@/lib/aqi";

/** Khuyến nghị theo cùng nguồn AQI với thẻ chính; nội dung do backend trả. */
export function HealthAdvice({ level, stale, source }: { level: AqiLevel | null; stale: boolean; source: StationAqi["source"] }) {
  const { t } = useTranslation();
  return (
    <section className="card" aria-labelledby="advice-title">
      <h2 id="advice-title" className="card__title">
        {t("aqi.adviceTitle")}
      </h2>
      {level ? (
        <>
          {(stale || source === "instant") && (
            <p className="card__sub">
              {source === "instant" ? t("aqi.adviceInstant") : t("aqi.adviceLastHour")}
              {stale && t("aqi.adviceStale")}
            </p>
          )}
          <p className="advice-text">
            <span className="advice__icon" style={{ background: level.soft, color: level.text_color }}>
              <HeartPulse size={20} aria-hidden="true" />
            </span>
            {level.advice}
          </p>
        </>
      ) : (
        <p className="card__sub">{t("aqi.adviceNone")}</p>
      )}
    </section>
  );
}
