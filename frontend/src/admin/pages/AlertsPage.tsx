import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BellOff, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AdminNode, AlertDetail, AlertItem, AlertLevel, AlertPage, AlertRule, Page, Reading, Severity } from "@/admin/api/types";
import { hasRole, useAuth } from "@/admin/auth/store";
import { ConfirmAction, KeyValues, NativeSelect, Pagination, StatusBadge } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/admin/components/ui/dialog";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/admin/components/ui/sheet";
import { Switch } from "@/admin/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/admin/components/ui/tabs";
import { Textarea } from "@/admin/components/ui/textarea";
import { ALERT_EVENT, ALERT_KIND, ALERT_STATUS, BASIS, METRIC, NOTIFY_STATUS, SEVERITY } from "@/admin/lib/labels";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { formatAge, formatDateTime, formatNumber } from "@/lib/format";

const PAGE_SIZE = 50;
const UNIT: Record<string, string> = { pm25: " µg/m³", pm10: " µg/m³", co2: " ppm", tvoc: " ppb", temperature: " °C", humidity: " %" };
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");
const ageS = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 1000 : null);

/** Cảnh báo (A4): đang hoạt động (gộp theo đối tượng), lịch sử có lọc, quy tắc (chỉ admin sửa). Bấm một cảnh báo mở
 * chi tiết: lịch sử sự kiện, trạng thái gửi Telegram, số đo quanh thời điểm, xác nhận / đóng tay. */
export function AlertsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "active";
  const alertId = params.get("alert");
  const [notice, setNotice] = useState<string | null>(null);
  const update = (patch: Record<string, string | null>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
      return next;
    }, { replace: true });
  const open = (id: number) => update({ alert: String(id) });
  return (
    <>
      <AdminPageHeader title="Cảnh báo" description="Sự cố vượt ngưỡng chất lượng không khí và trạng thái thiết bị. Xác nhận khi đang xử lý; cảnh báo tự đóng khi hết điều kiện, đóng tay khi không tự hết được." />
      <Notice message={notice} />
      <Tabs value={tab} onValueChange={(v) => update({ tab: v === "active" ? null : v, page: null })} className="tw:gap-3">
        <TabsList>
          <TabsTrigger value="active">Đang hoạt động</TabsTrigger>
          <TabsTrigger value="history">Lịch sử</TabsTrigger>
          <TabsTrigger value="rules">Quy tắc</TabsTrigger>
        </TabsList>
        <TabsContent value="active"><ActiveAlerts onOpen={open} /></TabsContent>
        <TabsContent value="history"><HistoryAlerts onOpen={open} /></TabsContent>
        <TabsContent value="rules"><Rules onDone={setNotice} /></TabsContent>
      </Tabs>
      <AlertSheet id={alertId} onClose={() => update({ alert: null })} onDone={setNotice} />
    </>
  );
}

/** Tên đối tượng + liên kết tới trang chi tiết node/Gateway. */
function Subject({ a }: { a: Pick<AlertItem, "subject_type" | "node_id" | "station_code" | "node_name" | "gateway_id"> & { gateway_name?: string | null } }) {
  if (a.subject_type === "node") {
    return <Link to={`/admin/nodes/${a.node_id}`} className="tw:font-medium tw:text-primary tw:hover:underline">{a.station_code} · {a.node_name}</Link>;
  }
  return <Link to={`/admin/gateways/${a.gateway_id}`} className="tw:font-medium tw:text-primary tw:hover:underline">{a.gateway_id}{a.gateway_name ? ` · ${a.gateway_name}` : ""}</Link>;
}

/** Giá trị theo loại cảnh báo: chỉ số có đơn vị, % pin, số cảm biến lỗi; mất kết nối không có giá trị. */
function valueText(a: Pick<AlertItem, "kind" | "metric">, v: number | null): string {
  if (v == null) return "—";
  if (a.kind === "threshold" && a.metric) return `${formatNumber(v, a.metric === "aqi" ? 0 : 1)}${UNIT[a.metric] ?? ""}`;
  if (a.kind === "battery_low") return `${formatNumber(v, 0)} %`;
  if (a.kind === "sensor_error") return `${formatNumber(v, 0)} cảm biến`;
  return "—";
}

function ActiveAlerts({ onOpen }: { onOpen: (id: number) => void }) {
  const q = useAdminQuery<AlertPage>("alerts", "/admin/alerts?status=active&page_size=200");
  const groups = new Map<string, AlertItem[]>();
  for (const a of q.data?.items ?? []) {
    const key = a.subject_type === "node" ? `node:${a.node_id}` : `gateway:${a.gateway_id}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const counts = q.data?.open_by_severity ?? {};
  return (
    <DataPanel
      title="Đang hoạt động"
      description={q.data && q.data.total > 0 ? (["critical", "warning", "info"] as Severity[]).filter((s) => counts[s]).map((s) => `${counts[s]} ${SEVERITY[s].toLowerCase()}`).join(" · ") : undefined}
    >
      {q.isPending && <LoadingRows rows={4} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel icon={BellOff} title="Không có cảnh báo nào đang mở">Mọi trạm và Gateway đang trong ngưỡng bình thường.</EmptyPanel>}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Mức</TableHead><TableHead>Cảnh báo</TableHead><TableHead className="tw:text-right">Hiện tại / đỉnh</TableHead>
              <TableHead>Mở lúc</TableHead><TableHead className="tw:text-right">Lặp</TableHead><TableHead>Trạng thái</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...groups.values()].map((items) => [
              <TableRow key={`g-${items[0].id}`} className="tw:bg-muted/30 tw:hover:bg-muted/30">
                <TableCell colSpan={7} className="tw:py-2 tw:text-sm"><Subject a={items[0]} /> <span className="tw:text-muted-foreground">· {items.length} cảnh báo</span></TableCell>
              </TableRow>,
              ...items.map((a) => (
                <TableRow key={a.id}>
                  <TableCell><StatusBadge code={a.severity} labels={SEVERITY} /></TableCell>
                  <TableCell className="tw:max-w-md tw:whitespace-normal">
                    <span className="tw:font-medium">{a.rule_name ?? ALERT_KIND[a.kind]}</span>
                    <span className="tw:block tw:truncate tw:text-xs tw:text-muted-foreground" title={a.message}>{a.message}</span>
                  </TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{valueText(a, a.last_value)}<span className="tw:block tw:text-xs tw:text-muted-foreground">đỉnh {valueText(a, a.peak_value)}</span></TableCell>
                  <TableCell className="tw:tabular-nums">{formatDateTime(a.opened_at)}<span className="tw:block tw:text-xs tw:text-muted-foreground">{formatAge(ageS(a.opened_at))}</span></TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{a.trigger_count}</TableCell>
                  <TableCell><StatusBadge code={a.status} labels={ALERT_STATUS} /></TableCell>
                  <TableCell className="tw:text-right"><Button variant="outline" size="sm" onClick={() => onOpen(a.id)} aria-label={`Chi tiết cảnh báo ${a.id}`}>Chi tiết</Button></TableCell>
                </TableRow>
              )),
            ])}
          </TableBody>
        </Table>
      )}
    </DataPanel>
  );
}

function HistoryAlerts({ onOpen }: { onOpen: (id: number) => void }) {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const page = Number(get("page") || 1) || 1;
  const set = (patch: Record<string, string>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
      if (!("page" in patch)) next.delete("page");
      return next;
    }, { replace: true });
  const q = useAdminQuery<AlertPage>("alerts", `/admin/alerts${qs({ status: get("status"), severity: get("severity"), kind: get("kind"), page, page_size: PAGE_SIZE })}`);
  return (
    <DataPanel
      toolbar={
        <>
          <NativeSelect label="Trạng thái" value={get("status")} onChange={(v) => set({ status: v })} options={[{ value: "", label: "Tất cả" }, ...Object.entries(ALERT_STATUS).map(([value, label]) => ({ value, label }))]} />
          <NativeSelect label="Mức" value={get("severity")} onChange={(v) => set({ severity: v })} options={[{ value: "", label: "Tất cả" }, ...Object.entries(SEVERITY).map(([value, label]) => ({ value, label }))]} />
          <NativeSelect label="Loại" value={get("kind")} onChange={(v) => set({ kind: v })} options={[{ value: "", label: "Tất cả" }, ...Object.entries(ALERT_KIND).map(([value, label]) => ({ value, label }))]} />
        </>
      }
      footer={q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={(p) => set({ page: String(p) })} />}
    >
      {q.isPending && <LoadingRows rows={5} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel icon={BellOff} title="Không có cảnh báo nào khớp bộ lọc" />}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Mức đỉnh</TableHead><TableHead>Cảnh báo</TableHead><TableHead>Đối tượng</TableHead>
              <TableHead>Mở lúc</TableHead><TableHead>Đóng lúc</TableHead><TableHead>Trạng thái</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((a) => (
              <TableRow key={a.id}>
                <TableCell><StatusBadge code={a.peak_severity} labels={SEVERITY} /></TableCell>
                <TableCell>{a.rule_name ?? ALERT_KIND[a.kind]}</TableCell>
                <TableCell><Subject a={a} /></TableCell>
                <TableCell className="tw:tabular-nums">{formatDateTime(a.opened_at)}</TableCell>
                <TableCell className="tw:tabular-nums">{a.resolved_at ? `${formatDateTime(a.resolved_at)}${a.resolution === "manual" ? " (tay)" : ""}` : "—"}</TableCell>
                <TableCell><StatusBadge code={a.status} labels={ALERT_STATUS} /></TableCell>
                <TableCell className="tw:text-right"><Button variant="outline" size="sm" onClick={() => onOpen(a.id)} aria-label={`Chi tiết cảnh báo ${a.id}`}>Chi tiết</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataPanel>
  );
}

// ---------- chi tiết ----------

function AlertSheet({ id, onClose, onDone }: { id: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const q = useAdminQuery<AlertDetail>("alerts", `/admin/alerts/${id}`, { enabled: Boolean(id) });
  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="tw:w-full tw:overflow-y-auto tw:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{q.data ? (q.data.rule_name ?? ALERT_KIND[q.data.kind]) : "Chi tiết cảnh báo"}</SheetTitle>
          <SheetDescription>{q.data ? q.data.message : "Đang tải…"}</SheetDescription>
        </SheetHeader>
        <div className="tw:grid tw:gap-5 tw:px-4 tw:pb-6">
          {q.isPending && <LoadingRows rows={4} />}
          {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
          {q.data && <AlertBody a={q.data} onDone={onDone} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function AlertBody({ a, onDone }: { a: AlertDetail; onDone: (msg: string) => void }) {
  return (
    <>
      <p className="tw:flex tw:flex-wrap tw:gap-2"><StatusBadge code={a.severity} labels={SEVERITY} /><StatusBadge code={a.status} labels={ALERT_STATUS} /></p>
      <KeyValues items={[
        ["Đối tượng", <Subject key="s" a={a} />],
        ["Mở lúc", formatDateTime(a.opened_at)],
        ["Lần vượt gần nhất", formatDateTime(a.last_triggered_at)],
        ["Số lần lặp", a.trigger_count],
        ["Giá trị đầu / đỉnh / cuối", `${valueText(a, a.first_value)} / ${valueText(a, a.peak_value)} / ${valueText(a, a.last_value)}`],
        ["Mức cao nhất", SEVERITY[a.peak_severity]],
        ["Đóng lúc", a.resolved_at ? `${formatDateTime(a.resolved_at)} (${a.resolution === "manual" ? "đóng tay" : "tự đóng"})` : "Chưa đóng"],
        ["Ghi chú", a.note],
      ]} />
      {a.status !== "resolved" && <AlertActions a={a} onDone={onDone} />}
      {a.subject_type === "node" && a.kind === "threshold" && a.metric && <AlertChart a={a} />}
      <section className="tw:grid tw:gap-2">
        <h3 className="tw:text-sm tw:font-semibold">Lịch sử</h3>
        <ol className="tw:grid tw:gap-2 tw:border-l tw:pl-4">
          {a.events.map((e) => (
            <li key={e.id} className="tw:text-sm">
              <span className="tw:font-medium">{ALERT_EVENT[e.event] ?? e.event}</span>
              {e.severity && <> · {SEVERITY[e.severity]}</>}
              {e.value != null && <> · {valueText(a, e.value)}</>}
              <span className="tw:block tw:text-xs tw:text-muted-foreground">{formatDateTime(e.occurred_at)}{typeof e.details?.note === "string" ? ` · ${e.details.note}` : ""}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="tw:grid tw:gap-2">
        <h3 className="tw:text-sm tw:font-semibold">Thông báo Telegram</h3>
        {a.notifications.length === 0 ? <p className="tw:text-sm tw:text-muted-foreground">Không có tin nào cho cảnh báo này.</p> : (
          <ul className="tw:grid tw:gap-2">
            {a.notifications.map((n) => {
              const ev = a.events.find((e) => e.id === n.alert_event_id);
              return (
                <li key={n.id} className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:text-sm">
                  <StatusBadge code={n.status} labels={NOTIFY_STATUS} />
                  <span>{ev ? ALERT_EVENT[ev.event] : "Sự kiện"}</span>
                  <span className="tw:text-xs tw:text-muted-foreground">{n.sent_at ? `gửi ${formatDateTime(n.sent_at)}` : n.last_error ?? ""}{n.attempts > 1 ? ` · ${n.attempts} lần thử` : ""}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

/** Xác nhận (khi đang mở) và đóng tay, có ghi chú. */
function AlertActions({ a, onDone }: { a: AlertDetail; onDone: (msg: string) => void }) {
  const client = useQueryClient();
  const id = useId();
  const [action, setAction] = useState<"acknowledge" | "resolve" | null>(null);
  const [note, setNote] = useState("");
  const act = useMutation({
    mutationFn: (kind: "acknowledge" | "resolve") => adminRequest(`/admin/alerts/${a.id}/${kind}`, { method: "POST", body: note.trim() ? { note: note.trim() } : {} }),
    onSuccess: (_, kind) => {
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "alerts"] });
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "overview"] });
      onDone(kind === "acknowledge" ? "Đã xác nhận cảnh báo." : "Đã đóng cảnh báo.");
      setAction(null);
      setNote("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (action) act.mutate(action);
  };
  return (
    <section className="tw:grid tw:gap-3 tw:rounded-md tw:border tw:p-3">
      {action === null ? (
        <div className="tw:flex tw:flex-wrap tw:gap-2">
          {a.status === "open" && <Button size="sm" onClick={() => setAction("acknowledge")}><Check aria-hidden="true" /> Xác nhận</Button>}
          <Button size="sm" variant="outline" onClick={() => setAction("resolve")}><X aria-hidden="true" /> Đóng tay</Button>
        </div>
      ) : (
        <form className="tw:grid tw:gap-2" onSubmit={submit}>
          <Label htmlFor={`${id}-note`}>{action === "acknowledge" ? "Ghi chú khi xác nhận (tùy chọn)" : "Lý do đóng tay (tùy chọn)"}</Label>
          <Textarea id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
          <p className="tw:text-xs tw:text-muted-foreground">{action === "acknowledge" ? "Cảnh báo vẫn được theo dõi và tự đóng khi hết điều kiện." : "Chỉ đóng tay khi điều kiện không tự hết được; lần vượt ngưỡng sau sẽ mở cảnh báo mới."}</p>
          {act.isError && <p role="alert" className="tw:text-sm tw:text-destructive">{errorText(act.error)}</p>}
          <div className="tw:flex tw:justify-end tw:gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setAction(null)}>Hủy</Button>
            <Button type="submit" size="sm" disabled={act.isPending}>{action === "acknowledge" ? "Xác nhận" : "Đóng cảnh báo"}</Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Số đo của node quanh thời điểm cảnh báo: từ 2 giờ trước khi mở tới lúc đóng (hoặc hiện tại), tối đa 7 ngày. */
function AlertChart({ a }: { a: AlertDetail }) {
  const opened = Date.parse(a.opened_at);
  const end = Math.min(a.resolved_at ? Date.parse(a.resolved_at) + 30 * 60_000 : Date.now(), opened + 7 * 86_400_000);
  const from = new Date(opened - 2 * 3_600_000).toISOString();
  const q = useAdminQuery<Page<Reading>>("nodes", `/admin/nodes/${a.node_id}/readings${qs({ from, to: new Date(end).toISOString(), page_size: 500 })}`);
  const column = a.metric === "aqi" ? "aqi_instant" : (a.metric as keyof Reading);
  const points = (q.data?.items ?? []).filter((r) => r.qc.length === 0).map((r): [number, number | null] => [Date.parse(r.measured_at), r[column] as number | null]).reverse();
  const name = a.metric === "aqi" ? "AQI tức thời" : (METRIC[a.metric ?? ""] ?? a.metric ?? "");
  return (
    <section className="tw:grid tw:gap-2">
      <h3 className="tw:text-sm tw:font-semibold">Số đo quanh thời điểm cảnh báo</h3>
      {q.isPending && <LoadingRows rows={2} />}
      {q.isError && <ErrorPanel message={q.error.message} />}
      {q.data && <SeriesChart title={name} emptyText="Không có số đo đáng tin trong khoảng này" series={[{ name, unit: UNIT[a.metric ?? ""]?.trim() ?? "", color: "#b91c1c", axis: 0, digits: a.metric === "aqi" ? 0 : 1, points }]} />}
    </section>
  );
}

// ---------- quy tắc ----------

const OPS = [">", ">=", "<", "<="] as const;
const clearOp = (op: string | null) => (op === "<" || op === "<=" ? "≥" : "<");
const OP_TEXT: Record<string, string> = { ">": ">", ">=": "≥", "<": "<", "<=": "≤" };

/** Mô tả điều kiện của quy tắc bằng chữ, vd "Cảnh báo: AQI ≥ 151 (hết khi < 141)". */
export function describeRule(r: AlertRule): string {
  switch (r.kind) {
    case "threshold":
      return `${r.levels.map((lv) => `${SEVERITY[lv.severity]}: ${METRIC[r.metric ?? ""] ?? r.metric} ${OP_TEXT[r.operator ?? ""] ?? r.operator} ${lv.threshold} (hết khi ${clearOp(r.operator)} ${lv.clear_threshold})`).join("; ")} · ${BASIS[r.basis ?? ""] ?? r.basis}`;
    case "node_offline":
      return "Quá ngưỡng mất kết nối của node (2 × chu kỳ + 5 phút, tối thiểu 10 phút) không có dữ liệu đáng tin";
    case "gateway_offline":
      return "Gateway không gửi request nào quá thời gian cấu hình (mặc định 15 phút)";
    case "battery_low":
      return "Pin < 20 % (hết khi ≥ 30 %), bỏ qua node dùng nguồn ngoài";
    case "sensor_error":
      return "Cảm biến đang bật lỗi từ 3 lần liên tiếp";
    default:
      return r.kind;
  }
}

function Rules({ onDone }: { onDone: (msg: string) => void }) {
  const client = useQueryClient();
  const isAdmin = hasRole(useAuth((s) => s.user), ["admin"]);
  const q = useAdminQuery<{ items: AlertRule[] }>("alerts", "/admin/alert-rules");
  const [editing, setEditing] = useState<AlertRule | "new" | null>(null);
  const write = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown; done: string }) => adminRequest(path, { method, body }),
    onSuccess: (_, v) => {
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "alerts"] });
      onDone(v.done);
    },
  });
  return (
    <DataPanel
      title="Quy tắc cảnh báo"
      description={isAdmin ? "Thêm, sửa, bật/tắt quy tắc. Tắt hoặc xóa quy tắc sẽ đóng các cảnh báo đang mở của nó." : "Chỉ quản trị viên được sửa quy tắc."}
      actions={isAdmin && <Button size="sm" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> Thêm quy tắc</Button>}
    >
      {write.isError && <ErrorPanel message={errorText(write.error)} />}
      {q.isPending && <LoadingRows rows={4} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel title="Chưa có quy tắc nào" />}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow><TableHead>Tên</TableHead><TableHead>Điều kiện</TableHead><TableHead>Phạm vi</TableHead><TableHead>Trạng thái</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((r) => (
              <TableRow key={r.id}>
                <TableCell><span className="tw:font-medium">{r.name}</span><span className="tw:block tw:text-xs tw:text-muted-foreground">{ALERT_KIND[r.kind] ?? r.kind}{r.severity ? ` · ${SEVERITY[r.severity]}` : ""}</span></TableCell>
                <TableCell className="tw:max-w-md tw:whitespace-normal tw:text-sm">{describeRule(r)}</TableCell>
                <TableCell>{r.node_id ? `Node #${r.node_id}` : "Mọi thiết bị"}</TableCell>
                <TableCell>
                  {isAdmin ? (
                    <label className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
                      <Switch checked={r.enabled} aria-label={`Bật quy tắc ${r.name}`} disabled={write.isPending}
                              onCheckedChange={(c) => write.mutate({ path: `/admin/alert-rules/${r.id}`, method: "PATCH", body: { enabled: c }, done: c ? `Đã bật "${r.name}".` : `Đã tắt "${r.name}".` })} />
                      {r.enabled ? "Bật" : "Tắt"}
                    </label>
                  ) : <StatusBadge code={r.enabled ? "ok" : "muted"} labels={{ ok: "Bật", muted: "Tắt" }} />}
                </TableCell>
                <TableCell>
                  {isAdmin && (
                    <div className="tw:flex tw:justify-end tw:gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(r)} aria-label={`Sửa quy tắc ${r.name}`}><Pencil aria-hidden="true" /></Button>
                      <ConfirmAction trigger={<Button size="sm" variant="ghost" aria-label={`Xóa quy tắc ${r.name}`}><Trash2 aria-hidden="true" /></Button>}
                                     title={`Xóa quy tắc "${r.name}"?`} description="Các cảnh báo đang mở của quy tắc này sẽ được đóng; lịch sử cảnh báo giữ lại." confirmLabel="Xóa" destructive
                                     onConfirm={() => write.mutate({ path: `/admin/alert-rules/${r.id}`, method: "DELETE", done: `Đã xóa "${r.name}".` })} />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing && <RuleDialog rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); onDone(msg); }} />}
    </DataPanel>
  );
}

const NEW_LEVEL: AlertLevel = { severity: "warning", threshold: 0, clear_threshold: 0 };

/** Thêm/sửa quy tắc (chỉ admin). Không đổi loại khi sửa; quy tắc theo dự báo chưa hỗ trợ. */
function RuleDialog({ rule, onClose, onSaved }: { rule: AlertRule | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const client = useQueryClient();
  const id = useId();
  const nodes = useAdminQuery<Page<AdminNode>>("nodes", "/admin/nodes?status=active&page_size=200");
  const [name, setName] = useState(rule?.name ?? "");
  const [kind, setKind] = useState<string>(rule?.kind ?? "threshold");
  const [metric, setMetric] = useState(rule?.metric ?? "pm25");
  const [basis, setBasis] = useState<string>(rule?.basis ?? "hourly");
  const [operator, setOperator] = useState<string>(rule?.operator ?? ">=");
  const [levels, setLevels] = useState<AlertLevel[]>(rule?.levels.length ? rule.levels : [NEW_LEVEL]);
  const [severity, setSeverity] = useState<string>(rule?.severity ?? "warning");
  const [nodeId, setNodeId] = useState(rule?.node_id ? String(rule.node_id) : "");
  const threshold = kind === "threshold";
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { name: name.trim(), node_id: nodeId ? Number(nodeId) : null };
      if (threshold) Object.assign(body, { metric, basis, operator, levels });
      else body.severity = severity;
      return rule ? adminRequest(`/admin/alert-rules/${rule.id}`, { method: "PATCH", body }) : adminRequest("/admin/alert-rules", { method: "POST", body: { ...body, kind } });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "alerts"] });
      onSaved(rule ? `Đã lưu quy tắc "${name.trim()}".` : `Đã thêm quy tắc "${name.trim()}".`);
    },
  });
  const setLevel = (i: number, patch: Partial<AlertLevel>) => setLevels((ls) => ls.map((lv, j) => (j === i ? { ...lv, ...patch } : lv)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto tw:sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{rule ? `Sửa quy tắc "${rule.name}"` : "Thêm quy tắc cảnh báo"}</DialogTitle>
          <DialogDescription>Mức cao hơn phải có ngưỡng nghiêm ngặt hơn; ngưỡng hết tạo khoảng trễ để cảnh báo không bật/tắt liên tục.</DialogDescription>
        </DialogHeader>
        <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
          <div className="tw:grid tw:gap-1.5">
            <Label htmlFor={`${id}-name`}>Tên quy tắc</Label>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!name.trim()} />
          </div>
          <div className="tw:grid tw:gap-4 tw:sm:grid-cols-2">
            {!rule && <NativeSelect label="Loại" value={kind} onChange={setKind} options={Object.entries(ALERT_KIND).map(([value, label]) => ({ value, label }))} />}
            <NativeSelect label="Áp dụng cho" value={nodeId} onChange={setNodeId}
                          options={[{ value: "", label: "Mọi thiết bị" }, ...(nodes.data?.items ?? []).map((n) => ({ value: String(n.id), label: `${n.station_code} · ${n.name}` }))]} />
            {!threshold && <NativeSelect label="Mức" value={severity} onChange={setSeverity} options={Object.entries(SEVERITY).map(([value, label]) => ({ value, label }))} />}
          </div>
          {threshold && (
            <>
              <div className="tw:grid tw:gap-4 tw:sm:grid-cols-3">
                <NativeSelect label="Chỉ số" value={metric} onChange={setMetric} options={Object.entries(METRIC).map(([value, label]) => ({ value, label }))} />
                <NativeSelect label="Cơ sở đánh giá" value={basis} onChange={setBasis} options={Object.entries(BASIS).map(([value, label]) => ({ value, label }))} />
                <NativeSelect label="So sánh" value={operator} onChange={setOperator} options={OPS.map((o) => ({ value: o, label: OP_TEXT[o] }))} />
              </div>
              <fieldset className="tw:grid tw:gap-2">
                <legend className="tw:mb-1 tw:text-sm tw:font-medium">Các mức (từ thấp tới cao)</legend>
                {levels.map((lv, i) => (
                  <div key={i} className="tw:grid tw:grid-cols-[1fr_1fr_1fr_auto] tw:items-end tw:gap-2">
                    <NativeSelect label={`Mức ${i + 1}`} value={lv.severity} onChange={(v) => setLevel(i, { severity: v as Severity })} options={Object.entries(SEVERITY).map(([value, label]) => ({ value, label }))} />
                    <div className="tw:grid tw:gap-1.5"><Label htmlFor={`${id}-t${i}`}>Ngưỡng mở</Label><Input id={`${id}-t${i}`} inputMode="decimal" value={String(lv.threshold)} onChange={(e) => setLevel(i, { threshold: Number(e.target.value.replace(",", ".")) || 0 })} /></div>
                    <div className="tw:grid tw:gap-1.5"><Label htmlFor={`${id}-c${i}`}>Ngưỡng hết</Label><Input id={`${id}-c${i}`} inputMode="decimal" value={String(lv.clear_threshold)} onChange={(e) => setLevel(i, { clear_threshold: Number(e.target.value.replace(",", ".")) || 0 })} /></div>
                    <Button type="button" variant="ghost" size="icon" disabled={levels.length === 1} onClick={() => setLevels((ls) => ls.filter((_, j) => j !== i))} aria-label={`Bỏ mức ${i + 1}`}><Trash2 aria-hidden="true" /></Button>
                  </div>
                ))}
                {levels.length < 3 && <Button type="button" variant="outline" size="sm" className="tw:justify-self-start" onClick={() => setLevels((ls) => [...ls, { ...NEW_LEVEL, severity: "critical" }])}><Plus aria-hidden="true" /> Thêm mức</Button>}
              </fieldset>
            </>
          )}
          {save.isError && <p role="alert" className="tw:text-sm tw:text-destructive">{errorText(save.error)}</p>}
          <div className="tw:flex tw:justify-end tw:gap-2 tw:border-t tw:pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>Hủy</Button>
            <Button type="submit" disabled={save.isPending || !name.trim()}>{rule ? "Lưu" : "Thêm quy tắc"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
