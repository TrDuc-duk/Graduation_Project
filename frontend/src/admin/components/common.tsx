import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useId } from "react";
import { type Tone, toneOf } from "@/admin/lib/labels";
import { cn } from "@/admin/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";

const TONE: Record<Tone, string> = {
  ok: "tw:bg-success-soft tw:text-success",
  warn: "tw:bg-warning-soft tw:text-warning",
  danger: "tw:bg-danger-soft tw:text-destructive",
  info: "tw:bg-info-soft tw:text-info",
  muted: "tw:bg-muted tw:text-muted-foreground",
};

/** Nhãn trạng thái: chữ tiếng Việt + màu theo mã (không chỉ màu). */
export function StatusBadge({ code, labels, className }: { code: string; labels: Record<string, string>; className?: string }) {
  return (
    <span className={cn("tw:inline-flex tw:items-center tw:rounded-full tw:px-2 tw:py-0.5 tw:text-xs tw:font-semibold tw:whitespace-nowrap", TONE[toneOf(code)], className)}>
      {labels[code] ?? code}
    </span>
  );
}

/** Phân trang: trang hiện tại / tổng, nút trước/sau. */
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Phân trang" className="tw:mt-3 tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-2 tw:text-sm tw:text-muted-foreground">
      <span>
        {total.toLocaleString("vi-VN")} dòng · trang {page}/{pages}
      </span>
      <span className="tw:flex tw:gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Trang trước">
          <ChevronLeft aria-hidden="true" /> Trước
        </Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Trang sau">
          Sau <ChevronRight aria-hidden="true" />
        </Button>
      </span>
    </nav>
  );
}

/** Nút thao tác cần xác nhận (ngưng hoạt động, xóa, từ chối…): hộp thoại trả focus về nút khi đóng. */
export function ConfirmAction({
  trigger,
  title,
  description,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Hủy</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className={destructive ? "tw:bg-destructive tw:hover:bg-destructive/90" : undefined}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Ô chọn gốc của trình duyệt (dễ dùng bằng bàn phím, đọc tốt với trình đọc màn hình) cho bộ lọc và form. */
export function NativeSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("tw:grid tw:gap-1.5", className)}>
      <label htmlFor={id} className="tw:text-sm tw:font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="tw:h-9 tw:rounded-md tw:border tw:border-input tw:bg-card tw:px-3 tw:text-sm tw:focus-visible:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Danh sách nhãn – giá trị (thông tin chi tiết thiết bị, sức khỏe hệ thống). */
export function KeyValues({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="tw:grid tw:grid-cols-1 tw:gap-x-6 tw:gap-y-3 tw:sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="tw:min-w-0">
          <dt className="tw:text-xs tw:text-muted-foreground">{k}</dt>
          <dd className="tw:text-sm tw:font-medium tw:break-words">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Thẻ chỉ số: nhãn, giá trị lớn, ghi chú. */
export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="tw:rounded-lg tw:border tw:bg-card tw:p-4">
      <p className="tw:text-xs tw:font-medium tw:text-muted-foreground">{label}</p>
      <p className={cn("tw:mt-1 tw:text-2xl tw:font-semibold tw:tabular-nums", tone && TONE[tone].split(" ")[1])}>{value}</p>
      {hint && <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Byte → "1,2 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} ${units[i]}`;
}

/** Payload/JSON hiển thị dạng text trong <pre> (không dựng HTML); quá dài thì cắt và ghi rõ. */
export function JsonBlock({ value, maxChars = 20_000 }: { value: unknown; maxChars?: number }) {
  const text = JSON.stringify(value, null, 2) ?? "null";
  const cut = text.length > maxChars;
  return (
    <div>
      <pre className="tw:max-h-96 tw:overflow-auto tw:rounded-md tw:bg-muted tw:p-3 tw:text-xs tw:leading-relaxed tw:whitespace-pre-wrap tw:break-all">
        {cut ? text.slice(0, maxChars) : text}
      </pre>
      {cut && <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">Đã cắt bớt: hiển thị {maxChars.toLocaleString("vi-VN")}/{text.length.toLocaleString("vi-VN")} ký tự.</p>}
    </div>
  );
}
