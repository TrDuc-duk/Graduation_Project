import { useTranslation } from "react-i18next";
import { RefreshCw, ServerCrash } from "lucide-react";
import { EmptyState } from "./EmptyState";

/** Lỗi khác (không phải không tìm thấy): thông điệp của backend + nút thử lại. */
export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={ServerCrash}
      title={t("common.loadFailed")}
      action={
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          <RefreshCw size={16} aria-hidden="true" /> {t("common.retry")}
        </button>
      }
    >
      {message}
    </EmptyState>
  );
}
