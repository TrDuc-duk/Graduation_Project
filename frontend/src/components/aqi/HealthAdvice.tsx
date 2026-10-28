import { HeartPulse } from "lucide-react";
import type { AqiLevel } from "@/api/publicTypes";

/** Khuyến nghị sức khỏe theo mức AQI giờ; nội dung do backend trả (cùng nội dung với trợ lý Xiaozhi). */
export function HealthAdvice({ level, stale }: { level: AqiLevel | null; stale: boolean }) {
  return (
    <section className="card" aria-labelledby="advice-title">
      <h2 id="advice-title" className="card__title">
        Khuyến nghị về sức khỏe
      </h2>
      {level ? (
        <>
          {stale && <p className="card__sub">Theo AQI giờ cuối cùng nhận được (số liệu cũ).</p>}
          <p className="advice-text">
            <span className="advice__icon" style={{ background: level.soft, color: level.text_color }}>
              <HeartPulse size={20} aria-hidden="true" />
            </span>
            {level.advice}
          </p>
        </>
      ) : (
        <p className="card__sub">Chưa có AQI giờ để đưa ra khuyến nghị.</p>
      )}
    </section>
  );
}
