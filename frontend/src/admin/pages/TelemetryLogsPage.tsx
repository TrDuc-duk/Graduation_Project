import { X } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { Batch, BatchDetail, Page } from "@/admin/api/types";
import { JsonBlock, NativeSelect, Pagination, SearchField, StatusBadge } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { formatDateTime, formatNumber } from "@/lib/format";

const PAGE_SIZE = 50;
const HTTP_TONE = (s: number) => (s >= 400 ? "error" : "ok");

/** Nhật ký telemetry (A7): mỗi request của thiết bị; xem payload gốc để chẩn đoán firmware. Cập nhật qua SSE. */
export function TelemetryLogsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const page = Number(get("page") || 1) || 1;
  const batchId = get("batch");
  const [gateway, setGateway] = useState(get("gateway_id"));
  const update = (patch: Record<string, string | null>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
      if (!("page" in patch) && !("batch" in patch)) next.delete("page");
      return next;
    }, { replace: true });
  const list = useAdminQuery<Page<Batch>>("ingest", `/admin/ingest/batches${qs({ gateway_id: get("gateway_id"), kind: get("kind"), status: get("status"), stale: get("stale"), page, page_size: PAGE_SIZE })}`);

  return (
    <>
      <AdminPageHeader title="Nhật ký telemetry" description="Mỗi request của Gateway (giữ 14 ngày); payload đã bỏ secret. Tự cập nhật khi có batch mới." />
      {batchId && <BatchPanel id={batchId} onClose={() => update({ batch: null })} />}
      <DataPanel
        toolbar={
          <>
            <SearchField label="Gateway" value={gateway} onChange={setGateway} onSubmit={() => update({ gateway_id: gateway.trim() || null })}
                         placeholder="vd GW_001" className="tw:w-full tw:sm:w-64" />
            <NativeSelect label="Loại" value={get("kind")} onChange={(v) => update({ kind: v })}
                          options={[{ value: "", label: "Tất cả" }, { value: "telemetry", label: "Telemetry" }, { value: "heartbeat", label: "Heartbeat" }, { value: "provision", label: "Đăng ký" }]} />
            <NativeSelect label="Kết quả" value={get("status")} onChange={(v) => update({ status: v })}
                          options={[{ value: "", label: "Tất cả" }, { value: "ok", label: "Thành công" }, { value: "partial", label: "Có bản ghi bị từ chối" }, { value: "error", label: "Lỗi (≥ 400)" }]} />
            <NativeSelect label="Nghi dữ liệu cũ" value={get("stale")} onChange={(v) => update({ stale: v })}
                          options={[{ value: "", label: "Tất cả" }, { value: "true", label: "Có" }, { value: "false", label: "Không" }]} />
          </>
        }
        footer={list.data && <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(p) => update({ page: String(p) })} />}
      >
        {list.isPending && <LoadingRows rows={6} />}
        {list.isError && <ErrorPanel message={list.error.message} onRetry={() => void list.refetch()} />}
        {list.data && list.data.items.length === 0 && <EmptyPanel title="Không có batch nào khớp bộ lọc">Nhật ký giữ 14 ngày; thử bỏ bớt bộ lọc.</EmptyPanel>}
        {list.data && list.data.items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nhận lúc</TableHead><TableHead>Gateway</TableHead><TableHead>Loại</TableHead><TableHead>HTTP</TableHead>
                <TableHead className="tw:text-right">Nhận / trùng / từ chối</TableHead><TableHead>Ghi chú</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.items.map((b) => (
                <TableRow key={b.id} aria-selected={String(b.id) === batchId} className="tw:aria-selected:bg-primary-soft">
                  <TableCell className="tw:tabular-nums">{formatDateTime(b.received_at)}</TableCell>
                  <TableCell>{b.gateway_id ?? "—"}<span className="tw:block tw:font-mono tw:text-xs tw:text-muted-foreground">{b.remote_ip ?? ""}</span></TableCell>
                  <TableCell>{b.kind}</TableCell>
                  <TableCell><StatusBadge code={HTTP_TONE(b.http_status)} labels={{ ok: String(b.http_status), error: String(b.http_status) }} /></TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{b.accepted} / {b.duplicates} / {b.rejected}</TableCell>
                  <TableCell className="tw:max-w-64 tw:truncate tw:text-xs tw:text-muted-foreground">
                    {[b.stale_suspected && `nghi dữ liệu cũ (${b.stale_reason})`, b.has_msg_id === false && "không msg_id", b.error].filter(Boolean).join(" · ") || "—"}
                  </TableCell>
                  <TableCell className="tw:text-right"><Button variant="outline" size="sm" onClick={() => update({ batch: String(b.id) })} aria-label={`Xem batch ${b.id}`}>Xem</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
    </>
  );
}

/** Chi tiết một batch: thống kê, payload gốc (text), các số đo được lưu kèm cờ. */
function BatchPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useAdminQuery<BatchDetail>("ingest", `/admin/ingest/batches/${id}`);
  return (
    <Card className="tw:mb-4 tw:border-primary/30" aria-label={`Batch ${id}`}>
      <CardHeader>
        <CardTitle>Batch #{id}</CardTitle>
        <CardAction><Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Đóng chi tiết batch"><X aria-hidden="true" /></Button></CardAction>
      </CardHeader>
      <CardContent className="tw:grid tw:gap-3">
        {q.isPending && <LoadingRows rows={2} />}
        {q.isError && <ErrorPanel message={q.error.message} />}
        {q.data && (
          <>
            <p className="tw:text-sm tw:text-muted-foreground">
              {formatDateTime(q.data.received_at)} · {q.data.gateway_id ?? "—"} · HTTP {q.data.http_status} · {q.data.item_count} mục · xử lý {formatNumber(q.data.processing_ms, 0)} ms
            </p>
            <JsonBlock value={q.data.payload} />
            {q.data.measurements.length > 0 && (
              <ul className="tw:grid tw:gap-1 tw:text-xs">
                {q.data.measurements.map((m) => (
                  <li key={`${m.id}-${m.measured_at}`} className="tw:font-mono">
                    #{m.id} {formatDateTime(m.measured_at)} PM2.5={formatNumber(m.pm25)} PM10={formatNumber(m.pm10)} {m.qc.length ? `[${m.qc.join(", ")}]` : ""}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
