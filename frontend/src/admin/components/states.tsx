import type { LucideIcon } from "lucide-react";
import { ArrowLeft, CheckCircle2, Inbox, RefreshCw, ServerCrash } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/admin/components/ui/button";
import { Skeleton } from "@/admin/components/ui/skeleton";
import { cn } from "@/admin/lib/utils";

/** Tiêu đề trang Admin: liên kết quay lại (trang chi tiết), tiêu đề, mô tả ngắn, vùng hành động chính bên phải. */
export function AdminPageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
}) {
  return (
    <header className="tw:mb-6 tw:grid tw:gap-2">
      {back && (
        <Link to={back.to} className="tw:inline-flex tw:w-fit tw:items-center tw:gap-1 tw:rounded-sm tw:text-sm tw:text-muted-foreground tw:outline-none tw:hover:text-foreground tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40">
          <ArrowLeft className="tw:size-4" aria-hidden="true" /> {back.label}
        </Link>
      )}
      <div className="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-x-4 tw:gap-y-3">
        <div className="tw:min-w-0">
          <h1 className="tw:text-2xl tw:font-semibold tw:tracking-tight">{title}</h1>
          {description && <div className="tw:mt-1 tw:max-w-3xl tw:text-sm tw:text-muted-foreground">{description}</div>}
        </div>
        {actions && <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Lớp cho CardContent chứa bảng: bảng sát mép thẻ (cột đầu/cuối thụt bằng lề thẻ), nội dung khác giữ lề. */
export const FLUSH_TABLE =
  "tw:px-0 tw:[&>:not([data-slot=table-container])]:mx-5 tw:[&_:is(th,td):first-child]:pl-5 tw:[&_:is(th,td):last-child]:pr-5";

/**
 * Khung danh sách dùng chung: tiêu đề (tùy chọn) + hành động, thanh lọc, nội dung (bảng sát mép khung; trạng thái
 * tải/rỗng/lỗi có lề), chân (phân trang). Giữ bố cục tìm kiếm – lọc – bảng – phân trang giống nhau ở mọi trang.
 */
export function DataPanel({
  title,
  description,
  actions,
  toolbar,
  footer,
  children,
  className,
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("tw:overflow-hidden tw:rounded-lg tw:border tw:bg-card", className)}>
      {(title || actions) && (
        <header className="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-3 tw:px-5 tw:pt-4 tw:pb-3">
          <div className="tw:min-w-0">
            {title && <h2 className="tw:text-base tw:font-semibold">{title}</h2>}
            {description && <p className="tw:mt-0.5 tw:text-sm tw:text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">{actions}</div>}
        </header>
      )}
      {toolbar && <div className="tw:grid tw:grid-cols-2 tw:items-end tw:gap-3 tw:border-b tw:px-5 tw:pb-4 tw:first:pt-4 tw:sm:flex tw:sm:flex-wrap tw:[&>form]:col-span-2">{toolbar}</div>}
      <div className="tw:[&_:is(th,td):first-child]:pl-5 tw:[&_:is(th,td):last-child]:pr-5 tw:[&>:not([data-slot=table-container])]:m-5">{children}</div>
      {footer && <div className="tw:border-t tw:px-5 tw:py-3">{footer}</div>}
    </section>
  );
}

/** Thông báo kết quả thao tác (vùng live luôn có mặt để trình đọc màn hình đọc được thông báo mới). */
export function Notice({ message }: { message: string | null }) {
  return (
    <div role="status" className={message ? "tw:mb-4 tw:flex tw:items-center tw:gap-2 tw:rounded-md tw:border tw:border-success/30 tw:bg-success-soft tw:px-3 tw:py-2 tw:text-sm tw:text-success" : "tw:sr-only"}>
      {message && <CheckCircle2 className="tw:size-4 tw:shrink-0" aria-hidden="true" />}
      {message}
    </div>
  );
}

/** Lỗi tải dữ liệu / thao tác: thông điệp của backend + nút thử lại. */
export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="tw:flex tw:flex-wrap tw:items-center tw:gap-3 tw:rounded-md tw:border tw:border-destructive/30 tw:bg-danger-soft tw:px-4 tw:py-3 tw:text-sm tw:text-destructive">
      <ServerCrash className="tw:size-4 tw:shrink-0" aria-hidden="true" />
      <span className="tw:min-w-0 tw:flex-1">{message}</span>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" /> Thử lại
        </Button>
      )}
    </div>
  );
}

/** Không có dữ liệu: biểu tượng, câu ngắn nói rõ tình trạng và gợi ý bước tiếp theo nếu có. */
export function EmptyPanel({ icon: Icon = Inbox, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div role="status" className="tw:grid tw:justify-items-center tw:gap-1.5 tw:px-4 tw:py-8 tw:text-center">
      <span className="tw:mb-1 tw:grid tw:size-10 tw:place-items-center tw:rounded-full tw:bg-muted">
        <Icon className="tw:size-5 tw:text-muted-foreground" aria-hidden="true" />
      </span>
      <p className="tw:text-sm tw:font-medium">{title}</p>
      {children && <p className="tw:max-w-md tw:text-sm tw:text-muted-foreground">{children}</p>}
    </div>
  );
}

/** Khung chờ cho bảng/khối đang tải lần đầu (giữ chỗ để bố cục không nhảy). */
export function LoadingRows({ rows = 4, label = "Đang tải dữ liệu" }: { rows?: number; label?: string }) {
  return (
    <div className="tw:grid tw:gap-2" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="tw:h-9 tw:w-full" />
      ))}
    </div>
  );
}
