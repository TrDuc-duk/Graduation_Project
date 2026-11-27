import { useTranslation } from "react-i18next";
import { Cloud, SunMedium, Thermometer, Umbrella, Wind } from "lucide-react";
import type { Weather } from "@/api/publicTypes";
import { formatNumber, formatTime } from "@/lib/format";
import { beaufort, compass, conditionKey, kmh, uvPercent, windStrength } from "@/lib/weather";
import { WeatherIcon } from "./WeatherIcon";

const TICKS = Array.from({ length: 12 }, (_, i) => i * 30);
const CARDINALS = [
  { key: "n", x: 60, y: 17 },
  { key: "e", x: 104, y: 64 },
  { key: "s", x: 60, y: 110 },
  { key: "w", x: 16, y: 64 },
] as const;

/** La bàn hướng gió: tam giác trên vòng chỉ hướng gió thổi tới từ đó, kim chỉ chiều gió đi; giữa ghi hướng tắt. */
function WindCompass({ direction }: { direction: number | null }) {
  const { t } = useTranslation();
  return (
    <svg className="wx-compass" viewBox="0 0 120 120" width="120" height="120" aria-hidden="true" focusable="false">
      <circle cx="60" cy="60" r="52" className="wx-compass__ring" />
      {TICKS.map((deg) => (
        <line key={deg} x1="60" y1="10" x2="60" y2={deg % 90 === 0 ? 4 : 7} className="wx-compass__tick"
          transform={`rotate(${deg} 60 60)`} />
      ))}
      {CARDINALS.map((c) => (
        <text key={c.key} x={c.x} y={c.y} className="wx-compass__label" textAnchor="middle" dominantBaseline="middle">
          {t(`weather.compassShort.${c.key}`)}
        </text>
      ))}
      {direction !== null && (
        <g transform={`rotate(${direction} 60 60)`}>
          <path d="M60 30 L60 86" className="wx-compass__needle" />
          <path d="M60 96 l-6 -11 h12 Z" className="wx-compass__head" />
          <path d="M60 12 l-6 -10 h12 Z" className="wx-compass__from" />
        </g>
      )}
      <circle cx="60" cy="60" r="17" className="wx-compass__hub" />
      <text x="60" y="61" className="wx-compass__hub-text" textAnchor="middle" dominantBaseline="middle">
        {direction === null ? "—" : t(`weather.compassShort.${compass(direction)}`)}
      </text>
    </svg>
  );
}

/** Mục "Thông số thời tiết" ở trang Tổng quan: lưới ô gồm gió (la bàn), gió giật, cảm giác như, mây, lượng mưa
 *  và UV (thanh màu WHO + lời khuyên). Không có độ ẩm (đã có số đo của cảm biến). Không có dữ liệu thì ẩn. */
export function WeatherDetails({ weather, stationName }: { weather: Weather | undefined; stationName: string }) {
  const { t } = useTranslation();
  if (!weather) return null;
  const level = weather.wind_speed === null ? null : beaufort(weather.wind_speed);
  const gustLevel = weather.wind_gusts === null ? null : beaufort(weather.wind_gusts);
  const uvAdvice = !weather.is_day && weather.uv_index === 0 ? t("weather.uvNight") : weather.uv_level && t(`weather.uvAdvice.${weather.uv_level}`);
  return (
    <section className="section wx" id="weather-details" aria-labelledby="weather-title">
      <div className="section__head section__head--row">
        <div>
          <h2 id="weather-title">{t("weather.title", { name: stationName })}</h2>
          <p className="section__sub">
            {t("weather.observed", { time: formatTime(Date.parse(weather.observed_at)) })}{" "}
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>
          </p>
        </div>
        <p className="wx__now">
          <WeatherIcon condition={weather.condition} isDay={weather.is_day} size={40} />
          <strong>{formatNumber(weather.temperature)} °C</strong>
          <span>{t(conditionKey(weather.condition, weather.is_day))}</span>
        </p>
      </div>

      <div className="wx__grid">
        <article className="wx-tile wx-tile--wind" data-testid="wx-wind">
          <WindCompass direction={weather.wind_direction} />
          <dl className="wx-tile__pairs">
            <div>
              <dt>{t("weather.direction")}</dt>
              <dd>
                {weather.wind_direction === null ? "—" : (
                  <>{weather.wind_direction}° <span>{t(`weather.compass.${compass(weather.wind_direction)}`)}</span></>
                )}
              </dd>
            </div>
            <div>
              <dt><Wind size={14} aria-hidden="true" /> {t("weather.speed")}</dt>
              <dd>
                {formatNumber(weather.wind_speed)} m/s
                {weather.wind_speed !== null && <span> ({kmh(weather.wind_speed)} km/h)</span>}
              </dd>
              {level !== null && <dd className="wx-tile__note">{t("weather.beaufort", { level })} · {t(`weather.strength.${windStrength(level)}`)}</dd>}
            </div>
          </dl>
        </article>

        <article className="wx-tile" data-testid="wx-gusts">
          <h3><Wind size={16} aria-hidden="true" /> {t("weather.gusts")}</h3>
          <p className="wx-tile__value">{formatNumber(weather.wind_gusts)} <small>m/s</small></p>
          {gustLevel !== null && <p className="wx-tile__note">{t("weather.beaufort", { level: gustLevel })} · {t(`weather.strength.${windStrength(gustLevel)}`)}</p>}
        </article>

        <article className="wx-tile" data-testid="wx-feels">
          <h3><Thermometer size={16} aria-hidden="true" /> {t("weather.feelsLikeShort")}</h3>
          <p className="wx-tile__value">{formatNumber(weather.apparent_temperature)} <small>°C</small></p>
          <p className="wx-tile__note">{t("weather.actual", { value: formatNumber(weather.temperature) })}</p>
        </article>

        <article className="wx-tile" data-testid="wx-cloud">
          <h3><Cloud size={16} aria-hidden="true" /> {t("weather.cloud")}</h3>
          <p className="wx-tile__value">{formatNumber(weather.cloud_cover, 0)} <small>%</small></p>
          <div className="wx-meter" aria-hidden="true"><span style={{ width: `${weather.cloud_cover ?? 0}%` }} /></div>
        </article>

        <article className="wx-tile" data-testid="wx-rain">
          <h3><Umbrella size={16} aria-hidden="true" /> {t("weather.precipitation")}</h3>
          <p className="wx-tile__value">{formatNumber(weather.precipitation)} <small>mm</small></p>
          <p className="wx-tile__note">{t("weather.lastMinutes", { minutes: weather.precipitation_minutes })}</p>
        </article>

        {weather.uv_level && weather.uv_index !== null && (
          <article className={`wx-tile wx-tile--uv wx-tile--uv-${weather.uv_level}`} data-testid="weather-uv">
            <h3><SunMedium size={16} aria-hidden="true" /> {t("weather.uvTitle")}</h3>
            <p className="wx-tile__value">
              {weather.uv_index} <span className="wx-uv-level">{t(`weather.uvLevel.${weather.uv_level}`)}</span>
            </p>
            <div className="wx-uvbar" aria-hidden="true">
              <span className="wx-uvbar__mark" style={{ left: `${uvPercent(weather.uv_index)}%` }} />
            </div>
            <p className="wx-tile__advice">{uvAdvice}</p>
          </article>
        )}
      </div>
    </section>
  );
}
