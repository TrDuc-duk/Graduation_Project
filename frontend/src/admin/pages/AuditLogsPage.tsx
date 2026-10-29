import { useState } from "react";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AuditLog, Page } from "@/admin/api/types";
import { JsonBlock, NativeSelect, Pagination } from "@/admin/components/common";
import { AdminPageHeader, EmptyPanel, ErrorPanel, LoadingRows } from "@/admin/components/states";
import { Card, CardContent } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { formatDateTime } from "@/lib/format";

const PAGE = 50;
const ENTITY = [
  { value: "", label: "Tất cả" }, { value: "node", label: "Node" }, { value: "gateway", label: "Gateway" },
  { value: "node_sensor", label: "Cảm biến" }, { value: "lora_network", label: "Mạng LoRa" }, { value: "ml_model", label: "Model" },
  { value: "user", label: "Tài khoản" }, { value: "outbox_event", label: "Outbox" },
];

/** Nhật ký thao tác (A9): ai làm gì, lúc nào, thay đổi gì (giá trị nhạy cảm đã được backend che). */
export function AuditLogsPage() {
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [applied, setApplied] = useState("");
  const [page, setPage] = useState(1);
  const q = useAdminQuery<Page<AuditLog>>("audit", `/admin/audit-logs${qs({ entity_type: entity, action: applied, page, page_size: PAGE })}`);
  return (
    <>
      <AdminPageHeader title="Nhật ký thao tác" description="Mọi thao tác ghi của khu quản trị và đăng ký thiết bị" />
      <Card className="tw:mb-4">
        <CardContent className="tw:grid tw:gap-3 tw:sm:grid-cols-2">
          <NativeSelect label="Đối tượng" value={entity} onChange={(v) => { setEntity(v); setPage(1); }} options={ENTITY} />
          <form className="tw:grid tw:gap-1.5" onSubmit={(e) => { e.preventDefault(); setApplied(action.trim()); setPage(1); }}>
            <Label htmlFor="audit-action">Hành động (Enter để lọc)</Label>
            <Input id="audit-action" value={action} onChange={(e) => setAction(e.target.value)} placeholder="vd node.approve" />
          </form>
        </CardContent>
      </Card>
      {q.isPending && <LoadingRows rows={6} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel title="Không có thao tác nào khớp bộ lọc" />}
      {q.data && q.data.items.length > 0 && (
        <>
          <ul className="tw:grid tw:gap-2">
            {q.data.items.map((l) => (
              <li key={l.id} className="tw:rounded-lg tw:border tw:bg-card tw:p-3 tw:text-sm">
                <p className="tw:flex tw:flex-wrap tw:gap-x-3">
                  <span className="tw:font-mono tw:text-xs tw:font-semibold">{l.action}</span>
                  <span>{l.entity_type ?? "—"} {l.entity_id ?? ""}</span>
                  <span className="tw:text-muted-foreground">bởi {l.username ?? "hệ thống"} · {formatDateTime(l.occurred_at)}{l.ip ? ` · ${l.ip}` : ""}</span>
                </p>
                {l.changes != null && <details className="tw:mt-1"><summary className="tw:cursor-pointer tw:text-xs">Thay đổi</summary><JsonBlock value={l.changes} /></details>}
              </li>
            ))}
          </ul>
          <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
