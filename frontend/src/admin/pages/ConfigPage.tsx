import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Save, Send } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { useAdminQuery } from "@/admin/api/hooks";
import type { AdminNode, Page, SettingItem } from "@/admin/api/types";
import { NativeSelect } from "@/admin/components/common";
import { AdminPageHeader, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Switch } from "@/admin/components/ui/switch";
import { SETTING_GROUP, SETTING_LABEL, SEVERITY } from "@/admin/lib/labels";
import { formatDateTime } from "@/lib/format";

const GROUPS = ["public", "devices", "quality", "limits", "telegram", "system", "forecast"] as const;
const GROUP_HINT: Record<string, string> = {
  public: "Trạm hiển thị khi người dùng không chia sẻ vị trí, và trạm Xiaozhi trả lời mặc định.",
  devices: "Ngưỡng xác định thiết bị mất kết nối; chu kỳ Gateway phải khớp firmware.",
  quality: "Điều kiện tính trung bình giờ và phát hiện dữ liệu bất thường.",
  limits: "Giới hạn chống quá tải cho telemetry, kết nối realtime và phiên đăng nhập.",
  telegram: "Bot token và chat id nằm trong .env của máy chủ; ở đây chỉ bật/tắt và chọn mức gửi.",
  system: "Ngưỡng cảnh báo dung lượng ổ đĩa trên trang Hệ thống.",
  forecast: "Thuộc phần dự báo AI, hiện chỉ xem.",
};

type Draft = Record<string, string | boolean>;

/** Giá trị hiện hành → giá trị trong form (số thành chuỗi để gõ được dấu phẩy; trạm null thành ""). */
function toDraft(items: SettingItem[]): Draft {
  return Object.fromEntries(
    items.filter((i) => i.editable).map((i) => [i.key, typeof i.value === "boolean" ? i.value : i.value == null ? "" : String(i.value)]),
  );
}

/** Giá trị trong form → giá trị gửi backend; số không hợp lệ trả `undefined` (báo lỗi tại chỗ). */
function parse(item: SettingItem, v: string | boolean): unknown {
  if (item.kind === "bool") return v;
  if (item.kind === "station") return v === "" ? null : v;
  if (item.kind === "choice") return v;
  const n = Number(String(v).trim().replace(",", "."));
  return String(v).trim() === "" || !Number.isFinite(n) ? undefined : n;
}

const readonlyText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v ?? "—"));

/** Cấu hình hệ thống (A8, chỉ admin): sửa `app_settings` theo nhóm, lưu một lần các khóa đã đổi; lỗi hiện cạnh trường. */
export function ConfigPage() {
  const client = useQueryClient();
  const q = useAdminQuery<{ items: SettingItem[] }>("settings", "/admin/settings", { refetchMs: 0 });
  const stations = useAdminQuery<Page<AdminNode>>("nodes", "/admin/nodes?status=active&page_size=200");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  const base = q.data ? toDraft(items) : {};
  const form = draft ?? base;
  const changed = items.filter((i) => i.editable && form[i.key] !== base[i.key]);

  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      adminRequest<{ changed: string[]; items: SettingItem[] }>("/admin/settings", { method: "PATCH", body: { values } }),
    onSuccess: (res) => {
      client.setQueryData([...adminKeys.all, "settings", "/admin/settings"], { items: res.items });
      setDraft(null);
      setErrors({});
      setNotice(res.changed.length ? `Đã lưu ${res.changed.length} thay đổi; có hiệu lực trong tối đa 30 giây.` : "Không có thay đổi nào.");
    },
    onError: (err) => {
      const fields = err instanceof ApiError ? (err.details.fields as Record<string, string> | undefined) : undefined;
      setErrors(fields ?? {});
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const values: Record<string, unknown> = {};
    const local: Record<string, string> = {};
    for (const item of changed) {
      const v = parse(item, form[item.key]);
      if (v === undefined) local[item.key] = item.kind === "int" ? "Phải là số nguyên" : "Phải là số";
      else values[item.key] = v;
    }
    setErrors(local);
    if (Object.keys(local).length === 0 && Object.keys(values).length > 0) save.mutate(values);
  };
  const set = (key: string, v: string | boolean) => setDraft({ ...form, [key]: v });
  const publicStations = (stations.data?.items ?? []).filter((n) => n.is_public);

  return (
    <>
      <AdminPageHeader title="Cấu hình" description="Thông số vận hành lưu trong cơ sở dữ liệu (app_settings). Thay đổi được ghi vào nhật ký thao tác." />
      <Notice message={notice} />
      {q.isPending && <LoadingRows rows={6} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && (
        <form onSubmit={submit} noValidate className="tw:grid tw:gap-4">
          {GROUPS.map((group) => {
            const groupItems = items.filter((i) => i.group === group);
            if (groupItems.length === 0) return null;
            return (
              <Card key={group}>
                <CardHeader className="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-3">
                  <div className="tw:min-w-0">
                    <CardTitle>{SETTING_GROUP[group]}</CardTitle>
                    <CardDescription>{GROUP_HINT[group]}</CardDescription>
                  </div>
                  {group === "telegram" && <NotifyTest onDone={setNotice} />}
                </CardHeader>
                <CardContent className="tw:grid tw:gap-x-6 tw:gap-y-4 tw:md:grid-cols-2">
                  {groupItems.map((item) => (
                    <Field key={item.key} item={item} value={form[item.key]} error={errors[item.key]} onChange={(v) => set(item.key, v)}
                           stations={publicStations} />
                  ))}
                </CardContent>
              </Card>
            );
          })}
          {save.isError && Object.keys(errors).length === 0 && <ErrorPanel message={(save.error as Error).message} />}
          <div className="tw:sticky tw:bottom-0 tw:flex tw:flex-wrap tw:items-center tw:justify-end tw:gap-2 tw:rounded-lg tw:border tw:bg-card/95 tw:px-4 tw:py-3 tw:backdrop-blur">
            <span className="tw:mr-auto tw:text-sm tw:text-muted-foreground" aria-live="polite">
              {changed.length ? `${changed.length} thay đổi chưa lưu` : "Chưa có thay đổi"}
            </span>
            <Button type="button" variant="ghost" disabled={!changed.length || save.isPending} onClick={() => { setDraft(null); setErrors({}); }}>
              <RotateCcw aria-hidden="true" /> Hoàn tác
            </Button>
            <Button type="submit" disabled={!changed.length || save.isPending}><Save aria-hidden="true" /> Lưu thay đổi</Button>
          </div>
        </form>
      )}
    </>
  );
}

/** Một khóa cấu hình: nhãn, ô nhập theo kiểu, mặc định/khoảng hợp lệ, lỗi, người sửa gần nhất. */
function Field({ item, value, error, onChange, stations }: {
  item: SettingItem;
  value: string | boolean | undefined;
  error?: string;
  onChange: (v: string | boolean) => void;
  stations: AdminNode[];
}) {
  const id = `setting-${item.key}`;
  const meta = SETTING_LABEL[item.key] ?? { label: item.key };
  const label = meta.unit ? `${meta.label} (${meta.unit})` : meta.label;
  const hint = [
    meta.hint,
    item.kind === "int" || item.kind === "float" ? `Mặc định ${readonlyText(item.default)} · khoảng ${item.min}–${item.max}` : null,
    item.updated_by ? `Sửa bởi ${item.updated_by} lúc ${formatDateTime(item.updated_at)}` : null,
  ].filter(Boolean).join(" · ");
  const help = (
    <>
      {hint && <p id={`${id}-h`} className="tw:text-xs tw:text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-e`} role="alert" className="tw:text-sm tw:text-destructive">{error}</p>}
    </>
  );
  const describedBy = [hint && `${id}-h`, error && `${id}-e`].filter(Boolean).join(" ") || undefined;

  if (!item.editable) {
    return (
      <div className="tw:grid tw:gap-1">
        <p className="tw:text-sm tw:font-medium">{label}</p>
        <p className="tw:rounded-md tw:bg-muted/60 tw:px-3 tw:py-2 tw:font-mono tw:text-xs tw:break-all">{readonlyText(item.value)}</p>
      </div>
    );
  }
  if (item.kind === "bool") {
    return (
      <div className="tw:grid tw:gap-1">
        <div className="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:rounded-md tw:border tw:px-3 tw:py-2">
          <Label htmlFor={id}>{label}</Label>
          <Switch id={id} checked={Boolean(value)} onCheckedChange={onChange} aria-describedby={describedBy} />
        </div>
        {help}
      </div>
    );
  }
  if (item.kind === "choice" || item.kind === "station") {
    const options = item.kind === "choice"
      ? item.choices.map((c) => ({ value: c, label: SEVERITY[c] ?? c }))
      : [{ value: "", label: "Chưa đặt" }, ...stations.map((n) => ({ value: n.station_code, label: `${n.station_code} · ${n.name}` }))];
    if (item.kind === "station" && typeof value === "string" && value && !options.some((o) => o.value === value)) {
      options.push({ value, label: `${value} (không còn công khai)` });
    }
    return (
      <div className="tw:grid tw:gap-1">
        <NativeSelect label={label} value={String(value ?? "")} onChange={onChange} options={options} />
        {help}
      </div>
    );
  }
  return (
    <div className="tw:grid tw:gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode={item.kind === "int" ? "numeric" : "decimal"} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}
             aria-invalid={Boolean(error)} aria-describedby={describedBy} className="tw:tabular-nums" />
      {help}
    </div>
  );
}

/** Gửi ngay một tin thử tới nhóm Telegram (kiểm tra token/chat id trong .env). */
function NotifyTest({ onDone }: { onDone: (msg: string) => void }) {
  const test = useMutation({
    mutationFn: () => adminRequest("/admin/system/notify-test", { method: "POST" }),
    onSuccess: () => onDone("Đã gửi tin thử tới Telegram."),
  });
  return (
    <div className="tw:grid tw:justify-items-end tw:gap-1">
      <Button type="button" variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
        <Send aria-hidden="true" /> Gửi tin thử
      </Button>
      {test.isError && <p role="alert" className="tw:max-w-xs tw:text-right tw:text-sm tw:text-destructive">{(test.error as Error).message}</p>}
    </div>
  );
}
