import type { AqiLevel } from "@/api/publicTypes";
import { StatusBanner } from "@/components/common/StatusBanner";

const TONE = { ok: "ok", info: "info", warning: "warning", critical: "danger" } as const;

/** Dải cảnh báo theo mức AQI giờ (U4): tiêu đề, thông điệp, tông do backend trả; `critical` dùng role="alert". */
export function AqiAlert({ level }: { level: AqiLevel | null }) {
  if (!level) return null;
  return (
    <StatusBanner tone={TONE[level.alert.tone]} title={level.alert.title}>
      {level.alert.message}
    </StatusBanner>
  );
}
