import type { AqiLevel } from "@/api/publicTypes";

/**
 * Chú giải 6 mức AQI Mỹ theo thang của backend; mức hiện tại được đánh dấu bằng viền và chữ "Hiện tại" (không chỉ
 * dựa vào màu). `vertical`: xếp dọc trong một thẻ; mặc định xếp ngang.
 */
export function AqiScale({ levels, current, vertical }: { levels: AqiLevel[]; current?: AqiLevel | null; vertical?: boolean }) {
  return (
    <ol className={`aqi-scale ${vertical ? "aqi-scale--vertical" : ""}`} aria-label="Thang AQI Mỹ">
      {levels.map((level) => {
        const active = current?.level === level.level;
        return (
          <li
            key={level.level}
            className={`aqi-scale__item ${active ? "aqi-scale__item--active" : ""}`}
            style={{ background: level.color, color: level.text_color }}
            aria-current={active ? "true" : undefined}
          >
            <span className="aqi-scale__label">{level.label}</span>
            <span className="aqi-scale__range">
              {level.min}–{level.max}
              {active && <strong> · Hiện tại</strong>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
