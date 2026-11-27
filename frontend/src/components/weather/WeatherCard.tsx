import { useTranslation } from "react-i18next";
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudRainWind, CloudSnow, CloudSun, Droplets,
  Moon, Navigation2, Sun, SunMedium, Umbrella, Wind, type LucideIcon,
} from "lucide-react";
import type { Weather, WeatherCondition } from "@/api/publicTypes";
import { formatNumber, formatTime } from "@/lib/format";
import { beaufort, compass, windStrength } from "@/lib/weather";

const ICONS: Record<WeatherCondition, LucideIcon> = {
  clear: Sun, mainly_clear: CloudSun, partly_cloudy: CloudSun, overcast: Cloud, fog: CloudFog,
  drizzle: CloudDrizzle, light_rain: CloudRain, rain: CloudRain, heavy_rain: CloudRainWind, showers: CloudRain,
  snow: CloudSnow, thunderstorm: CloudLightning, unknown: Cloud,
};
const NIGHT_ICONS: Partial<Record<WeatherCondition, LucideIcon>> = { clear: Moon, mainly_clear: CloudMoon, partly_cloudy: CloudMoon };

/** Tên trạng thái trời; trời quang ban đêm gọi là "trời quang" thay vì "nắng". */
function conditionKey(w: Weather): string {
  const night = !w.is_day && (w.condition === "clear" || w.condition === "mainly_clear");
  return `weather.condition.${w.condition}${night ? "_night" : ""}`;
}

/** Thẻ thời tiết tại trạm (Open-Meteo qua backend, chỉ để hiển thị): trời nắng/mưa, gió, UV kèm lời khuyên.
 *  Không có dữ liệu (tính năng tắt hoặc Open-Meteo lỗi) thì không hiện gì. */
export function WeatherCard({ weather }: { weather: Weather | undefined }) {
  const { t } = useTranslation();
  if (!weather) return null;
  const Icon = (!weather.is_day && NIGHT_ICONS[weather.condition]) || ICONS[weather.condition] || Cloud;
  const level = weather.wind_speed === null ? null : beaufort(weather.wind_speed);
  return (
    <section className="card weather" aria-labelledby="weather-title">
      <h2 id="weather-title" className="card__title">{t("weather.title")}</h2>
      <div className="weather__now">
        <Icon size={40} aria-hidden="true" className="weather__icon" />
        <div>
          <p className="weather__temp"><strong>{formatNumber(weather.temperature)} °C</strong> <span>{t(conditionKey(weather))}</span></p>
          {weather.apparent_temperature !== null && (
            <p className="weather__feels">{t("weather.feelsLike", { value: formatNumber(weather.apparent_temperature) })}</p>
          )}
        </div>
      </div>

      <dl className="weather__list">
        <div className="weather__wind">
          <dt><Wind size={16} aria-hidden="true" /> {t("weather.wind")}</dt>
          <dd>
            {formatNumber(weather.wind_speed)} m/s
            {level !== null && <span className="weather__muted"> · {t("weather.beaufort", { level })} ({t(`weather.strength.${windStrength(level)}`)})</span>}
          </dd>
          {weather.wind_direction !== null && (
            <dd className="weather__muted">
              <Navigation2 size={14} aria-hidden="true" className="weather__arrow"
                style={{ transform: `rotate(${weather.wind_direction + 180}deg)` }} />
              {t("weather.from", { dir: t(`weather.compass.${compass(weather.wind_direction)}`) })}
            </dd>
          )}
        </div>
        <div>
          <dt><Wind size={16} aria-hidden="true" /> {t("weather.gusts")}</dt>
          <dd>{formatNumber(weather.wind_gusts)} m/s</dd>
        </div>
        <div>
          <dt><Umbrella size={16} aria-hidden="true" /> {t("weather.precipitation")}</dt>
          <dd>{formatNumber(weather.precipitation)} mm <span className="weather__muted">{t("weather.lastMinutes", { minutes: weather.precipitation_minutes })}</span></dd>
        </div>
        <div>
          <dt><Droplets size={16} aria-hidden="true" /> {t("common.humidity")}</dt>
          <dd>{formatNumber(weather.humidity, 0)} %</dd>
        </div>
        <div>
          <dt><Cloud size={16} aria-hidden="true" /> {t("weather.cloud")}</dt>
          <dd>{formatNumber(weather.cloud_cover, 0)} %</dd>
        </div>
      </dl>

      {weather.uv_level && (
        <div className={`weather__uv weather__uv--${weather.uv_level}`} data-testid="weather-uv">
          <p className="weather__uv-head">
            <SunMedium size={18} aria-hidden="true" />
            <strong>{t("weather.uv", { value: weather.uv_index })}</strong>
            <span>{t(`weather.uvLevel.${weather.uv_level}`)}</span>
          </p>
          <p>{!weather.is_day && weather.uv_index === 0 ? t("weather.uvNight") : t(`weather.uvAdvice.${weather.uv_level}`)}</p>
        </div>
      )}

      <p className="card__sub">
        {t("weather.observed", { time: formatTime(Date.parse(weather.observed_at)) })}{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>
      </p>
    </section>
  );
}
