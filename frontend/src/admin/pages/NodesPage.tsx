import { Map as MapIcon, Rows3, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AdminNode, Page } from "@/admin/api/types";
import { NativeSelect, Pagination, StatusBadge } from "@/admin/components/common";
import { NodesMap } from "@/admin/components/NodesMap";
import { AdminPageHeader, EmptyPanel, ErrorPanel, LoadingRows } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { CONNECTIVITY, NODE_STATUS } from "@/admin/lib/labels";
import { formatAge, formatNumber } from "@/lib/format";

const PAGE_SIZE = 50;
const ageS = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 1000 : null);

/** Danh sách node (A5): lọc trạng thái/kết nối, tìm theo tên/mã; xem dạng bảng hoặc bản đồ. Bộ lọc nằm trên URL. */
export function NodesPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const connectivity = params.get("connectivity") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const view = params.get("view") === "map" ? "map" : "table";
  const [q, setQ] = useState(params.get("q") ?? "");
  const update = (patch: Record<string, string | null>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
      if (!("page" in patch)) next.delete("page");
      return next;
    }, { replace: true });
  const path = `/admin/nodes${qs({ status, connectivity, q: params.get("q"), page, page_size: PAGE_SIZE })}`;
  const nodes = useAdminQuery<Page<AdminNode>>("nodes", path);
  const items = useMemo(() => nodes.data?.items ?? [], [nodes.data]);

  return (
    <>
      <AdminPageHeader
        title="Node"
        description="Trạm cảm biến: trạng thái, kết nối, pin, chu kỳ gửi"
        actions={
          <div className="tw:flex tw:gap-1" role="group" aria-label="Kiểu hiển thị">
            <Button variant={view === "table" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "table"} onClick={() => update({ view: null, page: String(page) })}>
              <Rows3 aria-hidden="true" /> Bảng
            </Button>
            <Button variant={view === "map" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "map"} onClick={() => update({ view: "map", page: String(page) })}>
              <MapIcon aria-hidden="true" /> Bản đồ
            </Button>
          </div>
        }
      />
      <Card className="tw:mb-4">
        <CardContent className="tw:grid tw:gap-3 tw:sm:grid-cols-[1fr_12rem_12rem]">
          <form className="tw:grid tw:gap-1.5" role="search" onSubmit={(e) => { e.preventDefault(); update({ q: q.trim() || null }); }}>
            <Label htmlFor="node-q">Tìm theo tên, mã trạm, mã thiết bị</Label>
            <div className="tw:flex tw:gap-2">
              <Input id="node-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="vd ST001, NODE_007" />
              <Button type="submit" variant="outline" aria-label="Tìm"><Search aria-hidden="true" /></Button>
            </div>
          </form>
          <NativeSelect label="Trạng thái" value={status} onChange={(v) => update({ status: v })}
                        options={[{ value: "", label: "Tất cả" }, ...Object.entries(NODE_STATUS).map(([value, label]) => ({ value, label }))]} />
          <NativeSelect label="Kết nối" value={connectivity} onChange={(v) => update({ connectivity: v })}
                        options={[{ value: "", label: "Tất cả" }, ...Object.entries(CONNECTIVITY).map(([value, label]) => ({ value, label }))]} />
        </CardContent>
      </Card>
      {nodes.isPending && <LoadingRows rows={6} />}
      {nodes.isError && <ErrorPanel message={nodes.error.message} onRetry={() => void nodes.refetch()} />}
      {nodes.data && items.length === 0 && <EmptyPanel title="Không có node nào khớp bộ lọc" />}
      {nodes.data && items.length > 0 && view === "map" && <NodesMap nodes={items} />}
      {nodes.data && items.length > 0 && view === "table" && (
        <Card>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Trạm</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead>Kết nối</TableHead>
                  <TableHead>Nhận gần nhất</TableHead>
                  <TableHead className="tw:text-right">Pin</TableHead>
                  <TableHead className="tw:text-right">Chu kỳ (giây)</TableHead>
                  <TableHead>Gateway</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell>
                      <Link to={`/admin/nodes/${n.id}`} className="tw:font-medium tw:text-primary tw:hover:underline">{n.station_code} · {n.name}</Link>
                      <span className="tw:block tw:text-xs tw:text-muted-foreground">{n.device_code}{n.is_simulated ? " · Mô phỏng" : ""}{n.latitude == null ? " · chưa có tọa độ" : ""}</span>
                    </TableCell>
                    <TableCell><StatusBadge code={n.status} labels={NODE_STATUS} /></TableCell>
                    <TableCell><StatusBadge code={n.connectivity} labels={CONNECTIVITY} /></TableCell>
                    <TableCell>{formatAge(ageS(n.last_seen_at))}</TableCell>
                    <TableCell className="tw:text-right tw:tabular-nums">{n.battery_pct == null ? "—" : `${n.battery_pct} %`}</TableCell>
                    <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(n.effective_interval_s, 0)}</TableCell>
                    <TableCell>{n.last_gateway_id ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {nodes.data && <Pagination page={page} pageSize={PAGE_SIZE} total={nodes.data.total} onPage={(p) => update({ page: String(p) })} />}
    </>
  );
}
