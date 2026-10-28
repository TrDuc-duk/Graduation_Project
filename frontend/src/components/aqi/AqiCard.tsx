import { Angry, Annoyed, Clock, Droplets, Frown, type LucideIcon, Meh, Skull, Smile, Thermometer } from "lucide-react";
import type { AqiLevel, LevelKey, StationOut } from "@/api/publicTypes";
import { AnimatedValue } from "@/components/motion/AnimatedValue";
import { isOffline } from "@/lib/aqi";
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
  level: AqiLevel | null; // mức của AQI giờ (màu thẻ)
  units: Record<string, string>;
}

/**
 * Thẻ AQI kiểu IQAir: số chính là **AQI giờ** (giờ đã đóng gần nhất), màu theo mức do backend trả; AQI tức thời là
 * số phụ có nhãn riêng và không bao giờ tô màu thẻ. Chưa có AQI giờ → thẻ xám; trạm mất kết nối → thẻ mờ, ghi "cũ".
 */
export function AqiCard({ station, level, units }: Props) {
  const { hourly, latest } = station;
  const aqi = hourly?.aqi ?? null;
  const shown = aqi !== null ? level : null;
  const stale = isOffline(station);
  const Face = shown ? FACES[shown.level] : Meh;
  const style = shown ? { background: shown.color, color: shown.text_color } : undefined;
  const hourText = hourly ? `AQI giờ đến ${formatTime(Date.parse(hourly.hour_end))}` : "AQI giờ";

  return (
    <section
      className={`aqi-card ${shown ? "" : "aqi-card--empty"} ${stale ? "aqi-card--stale" : ""}`}
      aria-label="Chỉ số chất lượng không khí"
    >
      <div className="aqi-card__head" style={style}>
        <div className="aqi-card__box">
          <strong data-testid="aqi-hourly">
            <AnimatedValue value={aqi ?? EMPTY} />
          </strong>
          <span>AQI Mỹ</span>
        </div>
        <div className="aqi-card__level">
          <p>
            <AnimatedValue value={shown ? shown.label : "Chưa có AQI giờ"} />
          </p>
          <small>
            {hourText}
            {stale && aqi !== null && <span className="aqi-card__stale">Số liệu cũ</span>}
          </small>
        </div>
        <Face className="aqi-card__face" size={40} strokeWidth={1.5} aria-hidden="true" />
      </div>

      <p className="aqi-card__row">
        <span>AQI tức thời</span>
        <span data-testid="aqi-instant">
          <AnimatedValue value={latest?.aqi_instant ?? EMPTY} />
        </span>
      </p>
      <p className="aqi-card__row">
        <span>
          Bụi mịn <strong>PM2.5</strong>
        </span>
        <span>
          {formatNumber(latest?.pm25)} {latest?.pm25 != null && units.pm25}
        </span>
      </p>

      <dl className="aqi-card__weather">
        <div>
          <dt>
            <Thermometer size={16} aria-hidden="true" />
            <span className="sr-only">Nhiệt độ</span>
          </dt>
          <dd>
            {formatNumber(latest?.temperature)}
            {latest?.temperature != null && units.temperature}
          </dd>
        </div>
        <div>
          <dt>
            <Droplets size={16} aria-hidden="true" />
            <span className="sr-only">Độ ẩm</span>
          </dt>
          <dd>
            {formatNumber(latest?.humidity, 0)}
            {latest?.humidity != null && ` ${units.humidity}`}
          </dd>
        </div>
        <div>
          <dt>
            <Clock size={16} aria-hidden="true" />
            <span className="sr-only">Đo lúc</span>
          </dt>
          <dd>{latest ? formatTime(Date.parse(latest.measured_at)) : EMPTY}</dd>
        </div>
      </dl>
    </section>
  );
}
