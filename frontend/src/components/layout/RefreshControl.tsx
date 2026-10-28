import { Loader2, RefreshCw } from "lucide-react";
import type { SseStatus } from "@/hooks/useSse";
import { formatClock } from "@/lib/format";

/** Mô tả cách trang đang được cập nhật, theo trạng thái SSE. */
export function liveNote(status: SseStatus): string {
  return status === "open" ? "Cập nhật trực tiếp khi có số đo mới" : "Tự làm mới mỗi 60 giây";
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
  return (
    <>
      <p className="sync" aria-live="polite">
        {loading ? "Đang cập nhật…" : lastSuccessAt ? `Cập nhật lúc ${formatClock(lastSuccessAt)}` : "Chưa tải dữ liệu"}
        <span className="sync__sub">{liveNote(status)}</span>
      </p>
      <button type="button" className="btn btn--primary" onClick={onRefresh} disabled={loading} aria-label="Làm mới dữ liệu">
        {loading ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
        Làm mới
      </button>
    </>
  );
}
