import { useId } from "react";
import type { WeatherCondition } from "@/api/publicTypes";

/** Phần ghép nên một biểu tượng: mặt trời/trăng phía sau, mây (sáng hoặc tối), và hiện tượng rơi bên dưới. */
interface Parts {
  sky: "sun" | "moon" | null;
  cloud: "light" | "dark" | null;
  fall: "drizzle" | "rain" | "heavy" | "snow" | "storm" | "fog" | null;
}

/** Ban ngày/đêm chỉ khác ở trời quang và ít mây (mặt trời ↔ trăng). */
function partsOf(condition: WeatherCondition, isDay: boolean): Parts {
  const sky = isDay ? "sun" : "moon";
  switch (condition) {
    case "clear": return { sky, cloud: null, fall: null };
    case "mainly_clear":
    case "partly_cloudy": return { sky, cloud: "light", fall: null };
    case "overcast": return { sky: null, cloud: "dark", fall: null };
    case "fog": return { sky: null, cloud: "light", fall: "fog" };
    case "drizzle": return { sky: null, cloud: "light", fall: "drizzle" };
    case "light_rain":
    case "showers": return { sky, cloud: "dark", fall: "rain" };
    case "rain": return { sky: null, cloud: "dark", fall: "rain" };
    case "heavy_rain": return { sky: null, cloud: "dark", fall: "heavy" };
    case "snow": return { sky: null, cloud: "light", fall: "snow" };
    case "thunderstorm": return { sky: null, cloud: "dark", fall: "storm" };
    default: return { sky: null, cloud: "light", fall: null };
  } // fmt: skip
}

const CLOUD = "M20 46h26a10 10 0 0 0 1.6-19.9A14 14 0 0 0 21 24.5 10.8 10.8 0 0 0 20 46Z";
const RAYS = Array.from({ length: 8 }, (_, i) => i * 45);

/**
 * Biểu tượng thời tiết nhiều màu (SVG tự vẽ, viewBox 64): mặt trời/trăng, mây, mưa, dông, tuyết, sương mù.
 * Chuyển động nhẹ (tia nắng xoay, giọt mưa rơi) tắt khi người dùng bật giảm chuyển động. Chỉ để trang trí:
 * trạng thái trời luôn có chữ đi kèm.
 */
export function WeatherIcon({ condition, isDay, size = 48 }: { condition: WeatherCondition; isDay: boolean; size?: number }) {
  const id = useId().replace(/:/g, "");
  const p = partsOf(condition, isDay);
  const alone = p.cloud === null; // mặt trời/trăng đứng riêng thì to và ở giữa
  const skyAt = alone ? { x: 32, y: 32, r: 13 } : { x: 23, y: 22, r: 10 };
  const drops = p.fall === "heavy" ? [18, 26, 34, 42] : p.fall === "drizzle" ? [22, 32, 42] : [22, 32, 42];
  return (
    <svg className="wx-icon" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${id}sun`} cx="40%" cy="38%" r="70%">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="0.55" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#f59e0b" />
        </radialGradient>
        <linearGradient id={`${id}moon`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fef9c3" />
          <stop offset="1" stopColor="#facc15" />
        </linearGradient>
        <linearGradient id={`${id}cl`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#dbe4ee" />
        </linearGradient>
        <linearGradient id={`${id}cd`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a9b6c6" />
          <stop offset="1" stopColor="#6b7a8f" />
        </linearGradient>
        <linearGradient id={`${id}drop`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#0284c7" />
        </linearGradient>
      </defs>

      {p.sky === "sun" && (
        <g className="wx-sun">
          <g className="wx-rays" style={{ transformOrigin: `${skyAt.x}px ${skyAt.y}px` }}>
            {RAYS.map((deg) => (
              <rect key={deg} x={skyAt.x - 1.6} y={skyAt.y - skyAt.r - 8} width="3.2" height="5.5" rx="1.6" fill="#f59e0b"
                transform={`rotate(${deg} ${skyAt.x} ${skyAt.y})`} />
            ))}
          </g>
          <circle cx={skyAt.x} cy={skyAt.y} r={skyAt.r} fill={`url(#${id}sun)`} />
        </g>
      )}
      {p.sky === "moon" && (
        <>
          <mask id={`${id}crescent`}>
            <rect width="64" height="64" fill="#fff" />
            <circle cx={skyAt.x + skyAt.r * 0.55} cy={skyAt.y - skyAt.r * 0.4} r={skyAt.r * 0.85} fill="#000" />
          </mask>
          <circle cx={skyAt.x} cy={skyAt.y} r={skyAt.r} fill={`url(#${id}moon)`} mask={`url(#${id}crescent)`} />
        </>
      )}

      {p.cloud && (
        <path d={CLOUD} fill={`url(#${id}${p.cloud === "dark" ? "cd" : "cl"})`}
          stroke={p.cloud === "dark" ? "#5b687b" : "#b6c3d3"} strokeWidth="1.2" strokeLinejoin="round" />
      )}

      {(p.fall === "rain" || p.fall === "heavy" || p.fall === "drizzle") && (
        <g className="wx-drops">
          {drops.map((x, i) => (
            <path key={x} className="wx-drop" style={{ animationDelay: `${i * 0.25}s` }} fill={`url(#${id}drop)`}
              d={p.fall === "drizzle"
                ? `M${x} 51.5a1.8 1.8 0 1 0 0.01 0Z`
                : `M${x} 49c2 3 3 4.4 3 5.6a3 3 0 0 1-6 0c0-1.2 1-2.6 3-5.6Z`} />
          ))}
        </g>
      )}
      {p.fall === "storm" && (
        <>
          <path d="M33 44l-6 10h5l-3 8 10-12h-5l3-6Z" fill="#facc15" stroke="#ca8a04" strokeWidth="1" strokeLinejoin="round" />
          <path className="wx-drop" fill={`url(#${id}drop)`} d="M21 49c2 3 3 4.4 3 5.6a3 3 0 0 1-6 0c0-1.2 1-2.6 3-5.6Z" />
          <path className="wx-drop" style={{ animationDelay: "0.4s" }} fill={`url(#${id}drop)`} d="M45 49c2 3 3 4.4 3 5.6a3 3 0 0 1-6 0c0-1.2 1-2.6 3-5.6Z" />
        </>
      )}
      {p.fall === "snow" && (
        <g fill="#93c5fd">
          {[22, 32, 42].map((x, i) => (
            <circle key={x} className="wx-drop" style={{ animationDelay: `${i * 0.3}s` }} cx={x} cy={53} r="2.6" />
          ))}
        </g>
      )}
      {p.fall === "fog" && (
        <g stroke="#94a3b8" strokeWidth="3" strokeLinecap="round">
          <path d="M14 51h30" />
          <path d="M22 57h30" />
        </g>
      )}
    </svg>
  );
}
