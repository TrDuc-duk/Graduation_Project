import type { LucideIcon } from "lucide-react";
import { Inbox, RefreshCw, ServerCrash } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/admin/components/ui/button";
import { Skeleton } from "@/admin/components/ui/skeleton";

/** Tiêu đề trang Admin: tiêu đề, mô tả, vùng thao tác bên phải. */
export function AdminPageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="tw:mb-5 tw:flex tw:flex-wrap tw:items-end tw:justify-between tw:gap-3">
      <div className="tw:min-w-0">
        <h1 className="tw:text-xl tw:font-semibold tw:tracking-tight">{title}</h1>
        {description && <p className="tw:mt-1 tw:text-sm tw:text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">{actions}</div>}
    </header>
  );
}

/** Lỗi tải dữ liệu: thông điệp của backend + nút thử lại. */
export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="tw:flex tw:flex-wrap tw:items-center tw:gap-3 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-danger-soft tw:p-4 tw:text-sm tw:text-destructive">
      <ServerCrash className="tw:size-5 tw:shrink-0" aria-hidden="true" />
      <span className="tw:min-w-0 tw:flex-1">{message}</span>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" /> Thử lại
        </Button>
      )}
    </div>
  );
}

/** Danh sách rỗng. */
export function EmptyPanel({ icon: Icon = Inbox, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div role="status" className="tw:grid tw:justify-items-center tw:gap-2 tw:rounded-lg tw:border tw:border-dashed tw:p-8 tw:text-center">
      <Icon className="tw:size-8 tw:text-muted-foreground" aria-hidden="true" />
      <p className="tw:font-medium">{title}</p>
      {children && <p className="tw:max-w-md tw:text-sm tw:text-muted-foreground">{children}</p>}
    </div>
  );
}

/** Khung chờ cho bảng/khối đang tải lần đầu (giữ chỗ để bố cục không nhảy). */
export function LoadingRows({ rows = 4, label = "Đang tải dữ liệu" }: { rows?: number; label?: string }) {
  return (
    <div className="tw:grid tw:gap-2" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="tw:h-10 tw:w-full" />
      ))}
    </div>
  );
}
