import type { AqiLevel } from "@/api/publicTypes";
import { StatusBanner } from "@/components/common/StatusBanner";
import type { StationAqi } from "@/lib/aqi";

const TONE = { ok: "ok", info: "info", warning: "warning", critical: "danger" } as const;

/** Cảnh báo có cùng nguồn và màu với thẻ AQI; ghi rõ khi dùng số đo tức thời. */
export function AqiAlert({ level, source }: { level: AqiLevel | null; source: StationAqi["source"] }) {
  if (!level) return null;
  return (
    <StatusBanner tone={TONE[level.alert.tone]} title={level.alert.title}
      style={{ background: level.soft, color: level.text_color, borderColor: level.color }}>
      {source === "instant"
        ? `Theo AQI tức thời (${level.label}), tham khảo từ số đo mới nhất. ${level.advice}`
        : level.alert.message}
    </StatusBanner>
  );
}
