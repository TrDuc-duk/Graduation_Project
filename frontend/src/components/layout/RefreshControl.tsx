import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw } from "lucide-react";
import type { SseStatus } from "@/hooks/useSse";
import { formatClock } from "@/lib/format";

/** Khóa mô tả cách trang đang được cập nhật, theo trạng thái SSE. */
export function liveNote(status: SseStatus): string {
  return status === "open" ? "refresh.live" : "refresh.poll";
}

/** Chỉ báo lần tải thành công gần nhất + nút làm mới. */
export function RefreshControl({
  lastSuccessAt,
  loading,
  onRefresh,
  status,
}: {
  lastSuccessAt: Date | null;
  loading: boolean;
  onRefresh: () => void;
  status: SseStatus;
}) {
  const { t } = useTranslation();
  return (
    <>
      <p className="sync" aria-live="polite">
        {loading ? t("refresh.updating") : lastSuccessAt ? t("refresh.updatedAt", { time: formatClock(lastSuccessAt) }) : t("refresh.notLoaded")}
        <span className="sync__sub">{t(liveNote(status))}</span>
      </p>
      <button type="button" className="btn btn--primary" onClick={onRefresh} disabled={loading} aria-label={t("refresh.label")}>
        {loading ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
        {t("refresh.button")}
      </button>
    </>
  );
}
