import { type FormEvent, useId, useState } from "react";
import type { AdminNode } from "@/admin/api/types";
import { ENVIRONMENT, POWER } from "@/admin/lib/labels";
import { NativeSelect } from "./common";
import { type LatLng, LocationPicker } from "./LocationPicker";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";

/** Giá trị form thông tin trạm (khớp NodeInfo/NodeApproveIn của backend). */
export interface NodeFormValue {
  name: string;
  district: string;
  address: string;
  environment: AdminNode["environment"];
  power_source: AdminNode["power_source"];
  expected_interval_s: string; // ô nhập; rỗng = chưa đặt
  is_public: boolean;
  forecast_enabled: boolean;
  position: LatLng;
}

export function nodeFormFrom(n?: Partial<AdminNode>): NodeFormValue {
  return {
    name: n?.name ?? "",
    district: n?.district ?? "",
    address: n?.address ?? "",
    environment: n?.environment ?? "outdoor",
    power_source: n?.power_source ?? "unknown",
    expected_interval_s: n?.expected_interval_s ? String(n.expected_interval_s) : "",
    is_public: n?.is_public ?? true,
    forecast_enabled: n?.forecast_enabled ?? true,
    position: { lat: n?.latitude ?? null, lng: n?.longitude ?? null },
  };
}

/** Body gửi backend: chỉ trường được phép; tọa độ đi cặp (cả hai hoặc không gửi). */
export function nodeBody(v: NodeFormValue): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: v.name.trim(),
    district: v.district.trim() || null,
    address: v.address.trim() || null,
    environment: v.environment,
    power_source: v.power_source,
    is_public: v.is_public,
    forecast_enabled: v.forecast_enabled,
  };
  if (v.expected_interval_s.trim()) body.expected_interval_s = Number(v.expected_interval_s);
  if (v.position.lat != null && v.position.lng != null) {
    body.latitude = v.position.lat;
    body.longitude = v.position.lng;
  }
  return body;
}

/** Lỗi kiểm tra phía trình duyệt (backend vẫn kiểm tra lại): tên bắt buộc, chu kỳ 5–86 400 giây, tọa độ đi cặp. */
export function nodeFormErrors(v: NodeFormValue): Partial<Record<"name" | "interval" | "position", string>> {
  const e: Partial<Record<"name" | "interval" | "position", string>> = {};
  if (!v.name.trim()) e.name = "Nhập tên trạm.";
  const iv = v.expected_interval_s.trim();
  if (iv && (!Number.isInteger(Number(iv)) || Number(iv) < 5 || Number(iv) > 86_400)) e.interval = "Chu kỳ là số giây nguyên từ 5 đến 86 400.";
  const { lat, lng } = v.position;
  if ((lat == null) !== (lng == null)) e.position = "Nhập đủ cả vĩ độ và kinh độ (hoặc để trống cả hai).";
  else if (lat != null && (Number.isNaN(lat) || lat < -90 || lat > 90 || Number.isNaN(lng!) || lng! < -180 || lng! > 180)) e.position = "Tọa độ không hợp lệ.";
  return e;
}

/** Form thông tin trạm dùng cho duyệt node và sửa node: lỗi hiện cạnh trường, lỗi backend hiện cuối form. */
export function NodeForm({
  initial,
  submitLabel,
  pending,
  serverError,
  onSubmit,
}: {
  initial: NodeFormValue;
  submitLabel: string;
  pending: boolean;
  serverError: string | null;
  onSubmit: (body: Record<string, unknown>) => void;
}) {
  const [v, setV] = useState(initial);
  const [touched, setTouched] = useState(false);
  const id = useId();
  const errors = touched ? nodeFormErrors(v) : {};
  const set = <K extends keyof NodeFormValue>(k: K, value: NodeFormValue[K]) => setV((p) => ({ ...p, [k]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(nodeFormErrors(v)).length === 0) onSubmit(nodeBody(v));
  };
  const field = (key: string, label: string, input: React.ReactNode, error?: string) => (
    <div className="tw:grid tw:gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      {input}
      {error && <p id={`${id}-${key}-err`} className="tw:text-sm tw:text-destructive">{error}</p>}
    </div>
  );
  return (
    <form className="tw:grid tw:gap-6" onSubmit={submit} noValidate>
      <FormSection title="Thông tin trạm">
        {field("name", "Tên trạm", <Input id={`${id}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? `${id}-name-err` : undefined} />, errors.name)}
        <div className="tw:grid tw:gap-4 tw:sm:grid-cols-2">
          {field("district", "Khu vực", <Input id={`${id}-district`} value={v.district} onChange={(e) => set("district", e.target.value)} />)}
          {field("address", "Địa chỉ", <Input id={`${id}-address`} value={v.address} onChange={(e) => set("address", e.target.value)} />)}
        </div>
      </FormSection>
      <FormSection title="Vận hành">
        <div className="tw:grid tw:gap-4 tw:sm:grid-cols-3">
          <NativeSelect label="Môi trường đặt trạm" value={v.environment} onChange={(x) => set("environment", x as NodeFormValue["environment"])}
                        options={Object.entries(ENVIRONMENT).map(([value, label]) => ({ value, label }))} />
          <NativeSelect label="Nguồn điện" value={v.power_source} onChange={(x) => set("power_source", x as NodeFormValue["power_source"])}
                        options={Object.entries(POWER).map(([value, label]) => ({ value, label }))} />
          {field("interval", "Chu kỳ gửi kỳ vọng (giây)", <Input id={`${id}-interval`} inputMode="numeric" value={v.expected_interval_s} onChange={(e) => set("expected_interval_s", e.target.value)} aria-invalid={Boolean(errors.interval)} aria-describedby={errors.interval ? `${id}-interval-err` : undefined} />, errors.interval)}
        </div>
      </FormSection>
      <FormSection title="Vị trí trên bản đồ" hint="Trạm chỉ lên trang công khai khi có tọa độ.">
        <LocationPicker value={v.position} onChange={(p) => set("position", p)} />
        {errors.position && <p className="tw:text-sm tw:text-destructive">{errors.position}</p>}
      </FormSection>
      <FormSection title="Hiển thị">
        <div className="tw:flex tw:flex-wrap tw:gap-6">
          <label className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
            <Switch checked={v.is_public} onCheckedChange={(c) => set("is_public", c)} /> Công khai trên trang người dùng
          </label>
          <label className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
            <Switch checked={v.forecast_enabled} onCheckedChange={(c) => set("forecast_enabled", c)} /> Dự báo AQI
          </label>
        </div>
      </FormSection>
      {serverError && <p role="alert" className="tw:text-sm tw:text-destructive">{serverError}</p>}
      <div className="tw:flex tw:justify-end tw:border-t tw:pt-4">
        <Button type="submit" disabled={pending}>{submitLabel}</Button>
      </div>
    </form>
  );
}

/** Nhóm trường liên quan trong form: tiêu đề nhóm (chữ nhỏ in hoa, khác nhãn trường) gắn với nhóm cho trình đọc màn hình. */
function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="tw:grid tw:gap-3">
      <div>
        <h3 id={id} className="tw:text-xs tw:font-semibold tw:tracking-wide tw:text-muted-foreground tw:uppercase">{title}</h3>
        {hint && <p className="tw:mt-0.5 tw:text-xs tw:text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
