import { useState } from "react";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AuditLog, Page } from "@/admin/api/types";
import { JsonBlock, NativeSelect, Pagination, SearchField } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows } from "@/admin/components/states";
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
      <DataPanel
        toolbar={
          <>
            <NativeSelect label="Đối tượng" value={entity} onChange={(v) => { setEntity(v); setPage(1); }} options={ENTITY} />
            <SearchField label="Hành động" value={action} onChange={setAction} onSubmit={() => { setApplied(action.trim()); setPage(1); }}
                         placeholder="vd node.approve" className="tw:w-full tw:sm:w-72" />
          </>
        }
        footer={q.data && <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />}
      >
        {q.isPending && <LoadingRows rows={6} />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Không có thao tác nào khớp bộ lọc" />}
        {q.data && q.data.items.length > 0 && (
          <ul className="tw:m-0! tw:divide-y">
            {q.data.items.map((l) => (
              <li key={l.id} className="tw:grid tw:gap-1 tw:px-5 tw:py-3 tw:text-sm tw:sm:grid-cols-[10rem_1fr] tw:sm:gap-4">
                <span className="tw:text-muted-foreground tw:tabular-nums">{formatDateTime(l.occurred_at)}</span>
                <div className="tw:min-w-0">
                  <p className="tw:flex tw:flex-wrap tw:items-center tw:gap-x-2">
                    <span className="tw:rounded tw:bg-muted tw:px-1.5 tw:py-0.5 tw:font-mono tw:text-xs tw:font-semibold">{l.action}</span>
                    <span>{l.entity_type ?? "—"} {l.entity_id ?? ""}</span>
                    <span className="tw:text-muted-foreground">bởi {l.username ?? "hệ thống"}{l.ip ? ` · ${l.ip}` : ""}</span>
                  </p>
                  {l.changes != null && <details className="tw:mt-1"><summary className="tw:cursor-pointer tw:text-xs tw:text-muted-foreground tw:hover:text-foreground">Thay đổi</summary><JsonBlock value={l.changes} /></details>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DataPanel>
    </>
  );
}
