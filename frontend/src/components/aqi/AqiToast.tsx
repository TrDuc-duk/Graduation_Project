import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AqiLevel, LevelKey } from "@/api/publicTypes";

const ORDER: LevelKey[] = ["good", "moderate", "usg", "unhealthy", "very_unhealthy", "hazardous"];
const TOAST_MS = 15_000;

/** Mức có tăng từ `prev` lên `next` và `next` từ "Không lành mạnh cho nhóm nhạy cảm" (usg) trở lên không. */
export function isRiseToAlert(prev: LevelKey | null | undefined, next: LevelKey | null | undefined): boolean {
  if (!prev || !next) return false;
  return ORDER.indexOf(next) > ORDER.indexOf(prev) && ORDER.indexOf(next) >= ORDER.indexOf("usg");
}

/**
 * Thông báo nổi một lần khi AQI giờ của trạm đang xem tăng lên mức usg trở lên (SSE `hourly` làm dữ liệu trạm đổi
 * ngay). Đổi trạm không tính là tăng. Mức nghiêm trọng dùng `role="alert"`, còn lại `role="status"`.
 */
export function AqiToast({ station, stationName, level }: { station: string; stationName: string; level: AqiLevel | null }) {
  const { t } = useTranslation();
  const seen = useRef<{ station: string; level: LevelKey | null } | null>(null);
  const [shown, setShown] = useState<AqiLevel | null>(null);

  useEffect(() => {
    const prev = seen.current;
    const next = level?.level ?? null;
    if (prev && prev.station === station && isRiseToAlert(prev.level, next)) setShown(level);
    if (prev?.station !== station) setShown(null);
    seen.current = { station, level: next };
  }, [station, level]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!shown) return null;
  const critical = shown.alert.tone === "critical";
  return (
    <div className="aqi-toast" role={critical ? "alert" : "status"}
         style={{ background: shown.soft, color: shown.text_color, borderColor: shown.color }}>
      <div>
        <strong>{t("aqi.toastTitle", { station: stationName, level: shown.label })}</strong>
        <p>{shown.alert.message}</p>
      </div>
      <button type="button" className="aqi-toast__close" onClick={() => setShown(null)} aria-label={t("aqi.toastClose")}>
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
