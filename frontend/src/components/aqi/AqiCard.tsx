import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Angry, Annoyed, Frown, type LucideIcon, Meh, Skull, Smile } from "lucide-react";
import type { AqiLevel, LevelKey, StationOut } from "@/api/publicTypes";
import { AnimatedValue } from "@/components/motion/AnimatedValue";
import { isOffline, type StationAqi } from "@/lib/aqi";
import { EMPTY, formatNumber, formatTime } from "@/lib/format";

// Biểu tượng khuôn mặt theo mức AQI (giống IQAir); đi kèm nhãn chữ nên không chỉ dựa vào hình
const FACES: Record<LevelKey, LucideIcon> = {
  good: Smile,
  moderate: Meh,
  usg: Annoyed,
  unhealthy: Frown,
  very_unhealthy: Angry,
  hazardous: Skull,
};

interface Props {
  station: StationOut;
  aqi: StationAqi;
  units: Record<string, string>;
  levels: AqiLevel[] | undefined;
  /** Khối đặt ở cột phải của tấm (thời tiết), giống bố cục aqi.in. */
  aside?: ReactNode;
}

/** Vị trí (0–100 %) của giá trị AQI trên thanh: mỗi mức chiếm một đoạn bằng nhau, nội suy trong mức. */
export function barPercent(levels: AqiLevel[], value: number): number {
  const n = levels.length;
  const found = levels.findIndex((l) => value <= l.max);
  const idx = found === -1 ? n - 1 : found; // vượt mức cao nhất → nằm trong đoạn cuối
  const l = levels[idx];
  const within = Math.min(1, Math.max(0, (value - l.min) / Math.max(1, l.max - l.min)));
  return ((idx + within) / n) * 100;
}

/** Thanh thang AQI ngang: 6 đoạn màu theo backend, mốc số dưới thanh, điểm đánh dấu ở giá trị hiện tại. */
function AqiBar({ levels, value }: { levels: AqiLevel[]; value: number | null }) {
  return (
    <div className="aqi-bar" aria-hidden="true">
      <div className="aqi-bar__track">
        {levels.map((l) => (
          <span key={l.level} style={{ background: l.color }} title={l.label} />
        ))}
        {value !== null && <i className="aqi-bar__mark" style={{ left: `${barPercent(levels, value)}%` }} />}
      </div>
      <div className="aqi-bar__ticks">
        {levels.map((l, i) => (
          <span key={l.level}>{i === levels.length - 1 ? `${l.min}+` : l.min}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * Tấm AQI rộng ở đầu trang Tổng quan (bố cục theo aqi.in): nền tô theo màu mức AQI, số AQI to, nhãn mức kèm
 * khuôn mặt, PM2.5/PM10 và AQI phụ, thanh thang màu; cột phải dành cho thời tiết.
 * Ưu tiên AQI giờ; chưa có thì hiển thị AQI tức thời với nhãn tham khảo rõ ràng. Trạm mất kết nối có nhãn số liệu cũ.
 */
export function AqiCard({ station, aqi, units, levels, aside }: Props) {
  const { t } = useTranslation();
  const { hourly, latest } = station;
  const instant = aqi.source === "instant";
  const shown = aqi.level;
  const stale = isOffline(station);
  const Face = shown ? FACES[shown.level] : Meh;
  const vars = shown
    ? ({ "--lvl": shown.color, "--lvl-text": shown.text_color } as React.CSSProperties)
    : undefined;
  const hourText = instant ? t("aqi.fromLatest") : hourly ? t("aqi.hourUntil", { time: formatTime(Date.parse(hourly.hour_end)) }) : t("aqi.none");

  return (
    <section
      className={`aqi-card ${shown ? "" : "aqi-card--empty"} ${stale ? "aqi-card--stale" : ""} ${aside ? "aqi-card--aside" : ""}`}
      style={vars}
      aria-label={t("aqi.cardLabel")}
    >
      <div className="aqi-card__main">
        <p className="aqi-card__kind">
          <span className="aqi-card__dot" aria-hidden="true" />
          <span>{instant ? t("aqi.instant") : t("aqi.hourlyUs")}</span>
          <small>· {hourText}</small>
          {stale && aqi.value !== null && <span className="aqi-card__stale">{t("aqi.stale")}</span>}
        </p>

        <div className="aqi-card__head">
          <strong className="aqi-card__value" data-testid="aqi-current">
            <span data-testid={instant ? "aqi-instant" : "aqi-hourly"}>
              <AnimatedValue value={aqi.value ?? EMPTY} />
            </span>
          </strong>
          <div className="aqi-card__level">
            <Face className="aqi-card__face" size={30} strokeWidth={1.75} aria-hidden="true" />
            <p>
              <AnimatedValue value={shown ? shown.label : aqi.value != null ? t("aqi.loadingScale") : t("aqi.noneShort")} />
            </p>
          </div>
        </div>

        <dl className="aqi-card__stats">
          <div>
            <dt>PM2.5</dt>
            <dd>{formatNumber(latest?.pm25)} <small>{latest?.pm25 != null && units.pm25}</small></dd>
          </div>
          <div>
            <dt>PM10</dt>
            <dd>{formatNumber(latest?.pm10)} <small>{latest?.pm10 != null && units.pm10}</small></dd>
          </div>
          <div>
            <dt>{instant ? t("aqi.hourlyPending") : t("aqi.instant")}</dt>
            <dd data-testid={instant ? "aqi-hourly" : "aqi-instant"}>
              <AnimatedValue value={instant ? EMPTY : latest?.aqi_instant ?? EMPTY} />
            </dd>
          </div>
        </dl>

        {levels && <AqiBar levels={levels} value={aqi.value} />}
      </div>
      {aside && <div className="aqi-card__aside">{aside}</div>}
    </section>
  );
}
