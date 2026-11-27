import { useTranslation } from "react-i18next";
import { Navigation2, SunMedium, Thermometer } from "lucide-react";
import type { Weather } from "@/api/publicTypes";
import { formatNumber } from "@/lib/format";
import { compass, conditionKey } from "@/lib/weather";
import { WeatherIcon } from "./WeatherIcon";

/** Khối thời tiết gọn kiểu kính mờ trong phần đầu trang Tổng quan: biểu tượng, nhiệt độ, trạng thái trời,
 *  cảm giác như, gió và UV; bấm để xuống mục thông số chi tiết. Không có dữ liệu thì không hiện gì. */
export function WeatherGlass({ weather }: { weather: Weather | undefined }) {
  const { t } = useTranslation();
  if (!weather) return null;
  return (
    <a className="wx-glass" href="#weather-details">
      <div className="wx-glass__now">
        <WeatherIcon condition={weather.condition} isDay={weather.is_day} size={52} />
        <strong className="wx-glass__temp">{formatNumber(weather.temperature, 0)}°C</strong>
        <span className="wx-glass__cond">{t(conditionKey(weather.condition, weather.is_day))}</span>
      </div>
      <dl className="wx-glass__row">
        <div>
          <dt><Thermometer size={14} aria-hidden="true" /> {t("weather.feelsLikeShort")}</dt>
          <dd>{formatNumber(weather.apparent_temperature, 0)}°C</dd>
        </div>
        <div>
          <dt><Navigation2 size={14} aria-hidden="true" /> {t("weather.wind")}</dt>
          <dd>
            {formatNumber(weather.wind_speed)} m/s
            {weather.wind_direction !== null && <> · {t(`weather.compassShort.${compass(weather.wind_direction)}`)}</>}
          </dd>
        </div>
        <div>
          <dt><SunMedium size={14} aria-hidden="true" /> {t("weather.uvTitle")}</dt>
          <dd>
            {weather.uv_index ?? "—"}
            {weather.uv_level && <> · {t(`weather.uvLevel.${weather.uv_level}`)}</>}
          </dd>
        </div>
      </dl>
      <span className="wx-glass__more">{t("weather.more")} ›</span>
    </a>
  );
}
