import { Angry, Annoyed, Clock, Droplets, Frown, type LucideIcon, Meh, Skull, Smile, Thermometer } from "lucide-react";
import type { LevelKey, StationOut } from "@/api/publicTypes";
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
}

/**
 * Ưu tiên AQI giờ; chưa có thì hiển thị AQI tức thời với nhãn tham khảo rõ ràng.
 * Số chính và màu luôn dùng cùng nguồn AQI; trạm mất kết nối có nhãn số liệu cũ.
 */
export function AqiCard({ station, aqi, units }: Props) {
  const { hourly, latest } = station;
  const instant = aqi.source === "instant";
  const shown = aqi.level;
  const stale = isOffline(station);
  const Face = shown ? FACES[shown.level] : Meh;
  const style = shown ? { background: shown.color, color: shown.text_color } : undefined;
  const hourText = instant ? "Tham khảo từ số đo mới nhất" : hourly ? `AQI giờ đến ${formatTime(Date.parse(hourly.hour_end))}` : "Chưa có chỉ số AQI";

  return (
    <section
      className={`aqi-card ${shown ? "" : "aqi-card--empty"} ${stale ? "aqi-card--stale" : ""}`}
      aria-label="Chỉ số chất lượng không khí"
    >
      <div className="aqi-card__head" style={style}>
        <div className="aqi-card__box">
          <strong data-testid="aqi-current">
            <span data-testid={instant ? "aqi-instant" : "aqi-hourly"}>
              <AnimatedValue value={aqi.value ?? EMPTY} />
            </span>
          </strong>
          <span>{instant ? "AQI tức thời" : "AQI Mỹ theo giờ"}</span>
        </div>
        <div className="aqi-card__level">
          <p>
            <AnimatedValue value={shown ? shown.label : aqi.value != null ? "Đang tải thang AQI" : "Chưa có AQI"} />
          </p>
          <small>
            {hourText}
            {stale && aqi.value !== null && <span className="aqi-card__stale">Số liệu cũ</span>}
          </small>
        </div>
        <Face className="aqi-card__face" size={40} strokeWidth={1.5} aria-hidden="true" />
      </div>

      <p className="aqi-card__row">
        <span>{instant ? "AQI giờ (đang chờ)" : "AQI tức thời"}</span>
        <span data-testid={instant ? "aqi-hourly" : "aqi-instant"}>
          <AnimatedValue value={instant ? EMPTY : latest?.aqi_instant ?? EMPTY} />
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
