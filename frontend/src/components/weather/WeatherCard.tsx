import { useTranslation } from "react-i18next";
import { CloudSun, Droplets, Wind } from "lucide-react";
import type { Weather } from "@/api/publicTypes";
import { formatNumber, formatTime } from "@/lib/format";

/** Thẻ thời tiết tại trạm (OpenWeatherMap qua backend, chỉ để hiển thị); không có dữ liệu thì không hiện gì. */
export function WeatherCard({ weather }: { weather: Weather | undefined }) {
  const { t } = useTranslation();
  if (!weather) return null;
  return (
    <section className="card weather" aria-labelledby="weather-title">
      <h2 id="weather-title" className="card__title">{t("weather.title")}</h2>
      <p className="weather__now">
        <CloudSun size={32} aria-hidden="true" />
        <strong>{formatNumber(weather.temperature)} °C</strong>
        <span>{weather.description}</span>
      </p>
      <dl className="weather__list">
        <div>
          <dt><Droplets size={16} aria-hidden="true" /> {t("common.humidity")}</dt>
          <dd>{formatNumber(weather.humidity, 0)} %</dd>
        </div>
        <div>
          <dt><Wind size={16} aria-hidden="true" /> {t("weather.wind")}</dt>
          <dd>{formatNumber(weather.wind_speed)} m/s</dd>
        </div>
      </dl>
      <p className="card__sub">{t("weather.observed", { time: formatTime(Date.parse(weather.observed_at)) })}</p>
    </section>
  );
}
