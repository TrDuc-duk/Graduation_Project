import { HeartPulse } from "lucide-react";
import type { AqiLevel } from "@/api/publicTypes";
import type { StationAqi } from "@/lib/aqi";

/** Khuyến nghị theo cùng nguồn AQI với thẻ chính; nội dung do backend trả. */
export function HealthAdvice({ level, stale, source }: { level: AqiLevel | null; stale: boolean; source: StationAqi["source"] }) {
  return (
    <section className="card" aria-labelledby="advice-title">
      <h2 id="advice-title" className="card__title">
        Khuyến nghị về sức khỏe
      </h2>
      {level ? (
        <>
          {(stale || source === "instant") && (
            <p className="card__sub">
              {source === "instant" ? "Tham khảo theo AQI tức thời; chưa có AQI giờ." : "Theo AQI giờ cuối cùng nhận được."}
              {stale && " Số liệu cũ của trạm mất kết nối."}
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
        <p className="card__sub">Chưa có chỉ số AQI để đưa ra khuyến nghị.</p>
      )}
    </section>
  );
}
