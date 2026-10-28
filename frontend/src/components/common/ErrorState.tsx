import { RefreshCw, ServerCrash } from "lucide-react";
import { EmptyState } from "./EmptyState";

/** Lỗi khác (không phải không tìm thấy): thông điệp của backend + nút thử lại. */
export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={ServerCrash}
      title="Không tải được dữ liệu"
      action={
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          <RefreshCw size={16} aria-hidden="true" /> Thử lại
        </button>
      }
    >
      {message}
    </EmptyState>
  );
}
