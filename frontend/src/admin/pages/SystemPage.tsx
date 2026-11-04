import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { Health, JobRun, OutboxEvent, Page, SecurityEvent } from "@/admin/api/types";
import { hasRole, useAuth } from "@/admin/auth/store";
import { ConfirmAction, formatBytes, JsonBlock, KeyValues, NativeSelect, Pagination, Stat, StatusBadge } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, FLUSH_TABLE, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/admin/components/ui/tabs";
import { OUTBOX_STATUS, SEVERITY } from "@/admin/lib/labels";
import { cn } from "@/admin/lib/utils";
import { formatDateTime } from "@/lib/format";

const PAGE = 50;
const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} phút` : `${Math.round(s / 3600)} giờ`);

/** Hệ thống (A8): sức khỏe, job nền, sự kiện bảo mật, đường ống giờ, outbox lỗi (chạy lại: chỉ quản trị viên). */
export function SystemPage() {
  return (
    <>
      <AdminPageHeader title="Hệ thống" description="Sức khỏe tiến trình và cơ sở dữ liệu, job nền, bảo mật, hàng đợi" />
      <Health />
      <Tabs defaultValue="jobs" className="tw:mt-6 tw:gap-3">
        <TabsList>
          <TabsTrigger value="jobs">Job</TabsTrigger>
          <TabsTrigger value="security">Bảo mật</TabsTrigger>
          <TabsTrigger value="pipeline">Đường ống giờ</TabsTrigger>
          <TabsTrigger value="outbox">Outbox</TabsTrigger>
        </TabsList>
        <TabsContent value="jobs"><Jobs /></TabsContent>
        <TabsContent value="security"><Security /></TabsContent>
        <TabsContent value="pipeline"><Pipeline /></TabsContent>
        <TabsContent value="outbox"><Outbox /></TabsContent>
      </Tabs>
    </>
  );
}

function Health() {
  const q = useAdminQuery<Health>("system", "/admin/system/health", { refetchMs: 30_000 });
  if (q.isPending) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />;
  const h = q.data;
  const diskTone = h.disk.level === "ok" ? "ok" : h.disk.level === "warning" ? "warn" : "danger";
  return (
    <div className="tw:grid tw:gap-4">
      <div className="tw:grid tw:grid-cols-2 tw:gap-3 tw:lg:grid-cols-4">
        <Stat label="Cơ sở dữ liệu" value={h.db.status === "ok" ? "Hoạt động" : h.db.status} tone={h.db.status === "ok" ? "ok" : "danger"} hint={`PostgreSQL ${h.db.server_version} · ${formatBytes(h.db.size_bytes)}`} />
        <Stat label="Model" value={h.model.loaded_dir ?? "Chưa nạp"} tone={h.model.in_sync && h.model.loaded_dir ? "ok" : "danger"} hint={h.model.in_sync ? "Khớp bản đang kích hoạt" : "Khác bản kích hoạt (đang đồng bộ)"} />
        <Stat label="Ổ đĩa" value={`${h.disk.used_pct} %`} tone={diskTone} hint={`${formatBytes(h.disk.used_bytes)} / ${formatBytes(h.disk.total_bytes)} · cảnh báo ${h.disk.warn_pct} %, nghiêm trọng ${h.disk.critical_pct} %`} />
        <Stat label="Outbox" value={`${h.outbox.pending} chờ · ${h.outbox.failed} lỗi`} tone={h.outbox.failed ? "danger" : "ok"} hint={h.outbox.lag_s == null ? "Không trễ" : `Trễ ${Math.round(h.outbox.lag_s)} giây`} />
      </div>
      <Card>
        <CardHeader><CardTitle>Tiến trình</CardTitle></CardHeader>
        <CardContent className={cn("tw:grid tw:gap-4", FLUSH_TABLE)}>
          <KeyValues items={[
            ["Phiên bản", h.version], ["Tiến trình", h.process_id], ["Vai trò", h.app_role], ["Thời gian chạy", hours(h.uptime_s)],
            ["TimescaleDB / PostGIS", `${h.db.extensions.timescaledb ?? "thiếu"} / ${h.db.extensions.postgis ?? "thiếu"}`],
            ["Lịch job", h.scheduler.active_here ? (h.scheduler.running ? "Đang chạy ở tiến trình này" : "Chưa chạy") : "Chạy ở tiến trình worker"],
          ]} />
          {h.scheduler.jobs.length === 0 ? (
            <p className="tw:text-sm tw:text-muted-foreground">Tiến trình này không chạy job nền nên không có lần chạy nào để hiện.</p>
          ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Job</TableHead><TableHead>Lần gần nhất</TableHead><TableHead>Kết thúc</TableHead><TableHead>Thành công gần nhất</TableHead></TableRow></TableHeader>
            <TableBody>
              {h.scheduler.jobs.map((j) => (
                <TableRow key={j.job}><TableCell className="tw:font-mono tw:text-xs">{j.job}</TableCell><TableCell><StatusBadge code={j.status} labels={{ ok: "Thành công", error: "Lỗi", skipped: "Bỏ qua", running: "Đang chạy" }} /></TableCell>
                  <TableCell>{formatDateTime(j.finished_at)}</TableCell><TableCell>{formatDateTime(j.last_ok_at)}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
          )}
          <details>
            <summary className="tw:cursor-pointer tw:text-sm tw:font-medium tw:text-muted-foreground tw:hover:text-foreground">Dung lượng từng bảng</summary>
            <ul className="tw:mt-2 tw:grid tw:divide-y tw:text-sm">
              {h.tables.map((t) => (
                <li key={t.table} className="tw:flex tw:justify-between tw:gap-3 tw:py-1.5"><span className="tw:font-mono tw:text-xs">{t.table}</span>
                  <span className="tw:tabular-nums">{formatBytes(t.bytes)}{t.chunks != null && ` · ${t.compressed_chunks}/${t.chunks} chunk nén`}</span></li>
              ))}
            </ul>
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

function Jobs() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useAdminQuery<Page<JobRun>>("system", `/admin/system/jobs${qs({ status, page, page_size: PAGE })}`);
  return (
    <DataPanel title="Lịch sử job"
               toolbar={<NativeSelect label="Kết quả" value={status} onChange={(v) => { setStatus(v); setPage(1); }}
                 options={[{ value: "", label: "Tất cả" }, { value: "ok", label: "Thành công" }, { value: "error", label: "Lỗi" }, { value: "skipped", label: "Bỏ qua" }]} />}
               footer={q.data && q.data.items.length > 0 && <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />}>
        {q.isPending && <LoadingRows />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Không có lần chạy nào" />}
        {q.data && q.data.items.length > 0 && (
            <Table>
              <TableHeader><TableRow><TableHead>Job</TableHead><TableHead>Kết quả</TableHead><TableHead>Bắt đầu</TableHead><TableHead>Lỗi</TableHead></TableRow></TableHeader>
              <TableBody>
                {q.data.items.map((j) => (
                  <TableRow key={j.id}><TableCell className="tw:font-mono tw:text-xs">{j.job}</TableCell><TableCell><StatusBadge code={j.status} labels={{ ok: "Thành công", error: "Lỗi", skipped: "Bỏ qua", running: "Đang chạy" }} /></TableCell>
                    <TableCell>{formatDateTime(j.started_at)}</TableCell><TableCell className="tw:max-w-96 tw:truncate tw:text-xs" title={j.error ?? ""}>{j.error ?? "—"}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
        )}
    </DataPanel>
  );
}

function Security() {
  const [severity, setSeverity] = useState("");
  const [page, setPage] = useState(1);
  const q = useAdminQuery<Page<SecurityEvent>>("system", `/admin/system/security-events${qs({ severity, page, page_size: PAGE })}`);
  return (
    <DataPanel title="Sự kiện bảo mật" description="Đăng nhập sai, khóa tài khoản, dùng lại refresh token, thiết bị lạ, sai khóa Gateway, vượt giới hạn."
               toolbar={<NativeSelect label="Mức" value={severity} onChange={(v) => { setSeverity(v); setPage(1); }}
                 options={[{ value: "", label: "Tất cả" }, ...Object.entries(SEVERITY).map(([value, label]) => ({ value, label }))]} />}
               footer={q.data && q.data.items.length > 0 && <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />}>
        {q.isPending && <LoadingRows />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Không có sự kiện nào" />}
        {q.data && q.data.items.length > 0 && (
            <Table>
              <TableHeader><TableRow><TableHead>Lúc</TableHead><TableHead>Loại</TableHead><TableHead>Mức</TableHead><TableHead>Nguồn</TableHead></TableRow></TableHeader>
              <TableBody>
                {q.data.items.map((e) => (
                  <TableRow key={e.id}><TableCell>{formatDateTime(e.occurred_at)}</TableCell><TableCell className="tw:font-mono tw:text-xs">{e.kind}</TableCell>
                    <TableCell><StatusBadge code={e.severity} labels={SEVERITY} /></TableCell>
                    <TableCell className="tw:text-xs">{[e.source_ip, e.gateway_id, e.node_id && `node ${e.node_id}`].filter(Boolean).join(" · ") || "—"}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
        )}
    </DataPanel>
  );
}

function Pipeline() {
  const q = useAdminQuery<{ latest_hour: string | null; steps: string[]; pending: { hour_end: string; closed_at: string | null; alerts_done_at: string | null; eval_done_at: string | null; forecast_done_at: string | null; attempts: number; last_error: string | null }[] }>("system", "/admin/system/pipeline");
  return (
    <DataPanel title="Đường ống theo giờ" description={q.data ? `Các giờ chưa chạy xong mọi bước (đóng giờ, cảnh báo, đối chiếu, dự báo) hoặc đang lỗi. Giờ mới nhất đã ghi nhận: ${formatDateTime(q.data.latest_hour)}.` : "Các giờ chưa chạy xong mọi bước (đóng giờ, cảnh báo, đối chiếu, dự báo) hoặc đang lỗi."}>
        {q.isPending && <LoadingRows />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.pending.length === 0 && <EmptyPanel title="Mọi giờ đã xử lý xong" />}
        {q.data && q.data.pending.length > 0 && (
          <Table>
            <TableHeader><TableRow><TableHead>Giờ</TableHead><TableHead>Đóng giờ</TableHead><TableHead>Cảnh báo</TableHead><TableHead>Đối chiếu</TableHead><TableHead>Dự báo</TableHead><TableHead>Lần thử / lỗi</TableHead></TableRow></TableHeader>
            <TableBody>
              {q.data.pending.map((p) => (
                <TableRow key={p.hour_end}><TableCell>{formatDateTime(p.hour_end)}</TableCell>
                  {[p.closed_at, p.alerts_done_at, p.eval_done_at, p.forecast_done_at].map((d, i) => <TableCell key={i}><StatusBadge code={d ? "ok" : "pending"} labels={{ ok: "Xong", pending: "Chưa" }} /></TableCell>)}
                  <TableCell className="tw:text-xs">{p.attempts}{p.last_error ? ` · ${p.last_error}` : ""}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        )}
    </DataPanel>
  );
}

function Outbox() {
  const client = useQueryClient();
  const isAdmin = hasRole(useAuth((s) => s.user), ["admin"]);
  const [status, setStatus] = useState("failed");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const q = useAdminQuery<Page<OutboxEvent>>("system", `/admin/system/outbox${qs({ status, page, page_size: PAGE })}`);
  const retry = useMutation({
    mutationFn: (id: number) => adminRequest(`/admin/system/outbox/${id}/retry`, { method: "POST" }),
    onSuccess: (_, id) => {
      setNotice(`Đã đưa sự kiện #${id} về hàng chờ; dispatcher sẽ chạy lại.`);
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "system"] });
    },
  });
  return (
    <DataPanel title="Outbox" description='Sự kiện xử lý nền; lỗi quá 10 lần thì dừng ở trạng thái "Lỗi". Chạy lại chỉ dành cho quản trị viên.'
               toolbar={<NativeSelect label="Trạng thái" value={status} onChange={(v) => { setStatus(v); setPage(1); }}
                 options={Object.entries(OUTBOX_STATUS).map(([value, label]) => ({ value, label }))} />}
               footer={q.data && q.data.items.length > 0 && <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />}>
        <Notice message={notice} />
        {retry.isError && <ErrorPanel message={retry.error instanceof ApiError ? retry.error.message : "Không chạy lại được"} />}
        {q.isPending && <LoadingRows />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Không có sự kiện nào" />}
        {q.data && q.data.items.length > 0 && (
            <ul className="tw:m-0! tw:divide-y">
              {q.data.items.map((e) => (
                <li key={e.id} className="tw:grid tw:gap-2 tw:px-5 tw:py-3">
                  <div className="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-2 tw:text-sm">
                    <span><span className="tw:font-mono tw:text-xs">#{e.id} {e.kind}</span> · <StatusBadge code={e.status} labels={OUTBOX_STATUS} /> · {e.attempts} lần thử · {formatDateTime(e.created_at)}</span>
                    {isAdmin && e.status === "failed" && (
                      <ConfirmAction trigger={<Button size="sm" variant="outline"><RotateCcw aria-hidden="true" /> Chạy lại</Button>}
                                     title={`Chạy lại sự kiện #${e.id}?`} description="Sự kiện về hàng chờ và được xử lý lại theo thứ tự của nhóm; handler chạy lại không gây tác động trùng."
                                     confirmLabel="Chạy lại" onConfirm={() => retry.mutate(e.id)} />
                    )}
                  </div>
                  {e.last_error && <p className="tw:text-xs tw:text-destructive">{e.last_error}</p>}
                  <details><summary className="tw:cursor-pointer tw:text-xs tw:text-muted-foreground tw:hover:text-foreground">Payload</summary><JsonBlock value={e.payload} /></details>
                </li>
              ))}
            </ul>
        )}
    </DataPanel>
  );
}
