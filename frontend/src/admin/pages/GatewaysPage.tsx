import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Pause, Pencil, PowerOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AdminGateway, Batch, GatewayKey, GatewayNode, Page } from "@/admin/api/types";
import { hasRole, useAuth } from "@/admin/auth/store";
import { ConfirmAction, KeyValues, NativeSelect, Pagination, StatusBadge } from "@/admin/components/common";
import { type LatLng, LocationPicker } from "@/admin/components/LocationPicker";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/admin/components/ui/dialog";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { CONNECTIVITY, GATEWAY_STATUS, NODE_STATUS } from "@/admin/lib/labels";
import { formatDateTime } from "@/lib/format";

const PAGE_SIZE = 50;
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");

/** Danh sách Gateway (A5): trạng thái, kết nối, heartbeat, bản firmware (có/không gửi msg_id). */
export function GatewaysPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useAdminQuery<Page<AdminGateway>>("gateways", `/admin/gateways${qs({ status, page, page_size: PAGE_SIZE })}`);
  return (
    <>
      <AdminPageHeader title="Gateway" description="Gateway LoRa → HTTP: trạng thái, kết nối, heartbeat, firmware" />
      <DataPanel
        toolbar={
          <NativeSelect label="Trạng thái" value={status} onChange={(v) => setParams(v ? { status: v } : {}, { replace: true })}
                        options={[{ value: "", label: "Tất cả" }, ...Object.entries(GATEWAY_STATUS).map(([value, label]) => ({ value, label }))]} />
        }
        footer={q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={(p) => setParams({ ...(status ? { status } : {}), page: String(p) }, { replace: true })} />}
      >
        {q.isPending && <LoadingRows />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data && q.data.items.length === 0 && <EmptyPanel title="Không có Gateway nào">Gateway lạ gửi dữ liệu sẽ xuất hiện ở mục Chờ duyệt.</EmptyPanel>}
        {q.data && q.data.items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Gateway</TableHead><TableHead>Trạng thái</TableHead><TableHead>Kết nối</TableHead>
                <TableHead>Heartbeat gần nhất</TableHead><TableHead>Telemetry gần nhất</TableHead><TableHead>Firmware</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.items.map((g) => (
                <TableRow key={g.id}>
                  <TableCell>
                    <Link to={`/admin/gateways/${g.id}`} className="tw:font-medium tw:text-primary tw:hover:underline">{g.id} · {g.name}</Link>
                    <span className="tw:block tw:text-xs tw:text-muted-foreground">{g.location_desc ?? "—"}</span>
                  </TableCell>
                  <TableCell><StatusBadge code={g.status} labels={GATEWAY_STATUS} /></TableCell>
                  <TableCell><StatusBadge code={g.connectivity} labels={CONNECTIVITY} /></TableCell>
                  <TableCell className="tw:tabular-nums">{formatDateTime(g.last_heartbeat_at)}</TableCell>
                  <TableCell className="tw:tabular-nums">{formatDateTime(g.last_telemetry_at)}</TableCell>
                  <TableCell>{g.sends_msg_id == null ? "—" : g.sends_msg_id ? "Có msg_id" : "Không msg_id (30 chân)"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
    </>
  );
}

/** Chi tiết Gateway: thông tin, sửa, duyệt/tạm dừng/ngưng hoạt động, node đã chuyển tiếp, batch gần đây. */
export function GatewayDetailPage() {
  const id = useParams().id ?? "";
  const client = useQueryClient();
  const g = useAdminQuery<AdminGateway>("gateways", `/admin/gateways/${id}`);
  const nodes = useAdminQuery<GatewayNode[]>("gateways", `/admin/gateways/${id}/nodes`);
  const batches = useAdminQuery<Page<Batch>>("ingest", `/admin/gateways/${id}/batches${qs({ page_size: 20 })}`);
  const [notice, setNotice] = useState<string | null>(null);
  const write = useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: string; body?: unknown; done: string }) => adminRequest(path, { method, body }),
    onSuccess: (_, v) => {
      void client.invalidateQueries({ queryKey: adminKeys.all });
      setNotice(v.done);
    },
  });
  if (g.isPending) return <LoadingRows rows={6} />;
  if (g.isError) return <ErrorPanel message={g.error.message} onRetry={() => void g.refetch()} />;
  const gw = g.data;
  return (
    <>
      <AdminPageHeader
        back={{ to: "/admin/gateways", label: "Danh sách Gateway" }}
        title={`${gw.id} · ${gw.name}`}
        description={<span className="tw:flex tw:gap-2"><StatusBadge code={gw.status} labels={GATEWAY_STATUS} /><StatusBadge code={gw.connectivity} labels={CONNECTIVITY} /></span>}
        actions={
          <>
            <EditGateway gw={gw} pending={write.isPending} onSave={(body) => write.mutate({ path: `/admin/gateways/${gw.id}`, method: "PATCH", body, done: "Đã lưu thông tin Gateway." })} />
            {(gw.status === "pending" || gw.status === "disabled") && (
              <Button size="sm" onClick={() => write.mutate({ path: `/admin/gateways/${gw.id}/approve`, body: {}, done: `Đã duyệt ${gw.id}.` })}><Check aria-hidden="true" /> Duyệt</Button>
            )}
            {gw.status === "active" && (
              <ConfirmAction trigger={<Button variant="outline" size="sm"><Pause aria-hidden="true" /> Tạm dừng</Button>} title={`Tạm dừng ${gw.id}?`}
                             description="Dữ liệu Gateway gửi trong lúc tạm dừng bị bỏ. Duyệt lại để chạy tiếp." confirmLabel="Tạm dừng" destructive
                             onConfirm={() => write.mutate({ path: `/admin/gateways/${gw.id}`, method: "PATCH", body: { status: "disabled" }, done: `Đã tạm dừng ${gw.id}.` })} />
            )}
            {gw.status !== "retired" && (
              <ConfirmAction trigger={<Button variant="outline" size="sm"><PowerOff aria-hidden="true" /> Ngưng hoạt động</Button>} title={`Ngưng hoạt động ${gw.id}?`}
                             description="Giữ dữ liệu đã có; telemetry gửi sau đó bị bỏ. Không bật lại được." confirmLabel="Ngưng hoạt động" destructive
                             onConfirm={() => write.mutate({ path: `/admin/gateways/${gw.id}/retire`, done: `Đã ngưng hoạt động ${gw.id}.` })} />
            )}
          </>
        }
      />
      <Notice message={notice} />
      {write.isError && <div className="tw:mb-4"><ErrorPanel message={errorText(write.error)} /></div>}
      <div className="tw:grid tw:grid-cols-1 tw:gap-4 tw:xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Thông tin</CardTitle></CardHeader>
          <CardContent>
            <KeyValues items={[
              ["Mô tả vị trí", gw.location_desc], ["Tọa độ", gw.latitude == null ? "Chưa có" : `${gw.latitude}, ${gw.longitude}`],
              ["Mạng LoRa", gw.lora_network_id], ["IP gần nhất", gw.last_ip],
              ["Heartbeat gần nhất", formatDateTime(gw.last_heartbeat_at)], ["Telemetry gần nhất", formatDateTime(gw.last_telemetry_at)],
              ["Firmware", gw.sends_msg_id == null ? "—" : gw.sends_msg_id ? "Có gửi msg_id" : "Không gửi msg_id (bản 30 chân)"],
              ["Bị từ chối từ", formatDateTime(gw.telemetry_rejected_since)], ["Duyệt lúc", formatDateTime(gw.approved_at)],
            ]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Node đã chuyển tiếp</CardTitle></CardHeader>
          <CardContent>
            {nodes.data?.length === 0 && <p className="tw:text-sm tw:text-muted-foreground">Chưa chuyển tiếp node nào.</p>}
            <ul className="tw:grid tw:divide-y tw:text-sm">
              {nodes.data?.map((n) => (
                <li key={n.node_id} className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:py-2 tw:first:pt-0 tw:last:pb-0">
                  <Link className="tw:font-medium tw:text-primary tw:hover:underline" to={`/admin/nodes/${n.node_id}`}>{n.station_code} · {n.name}</Link>
                  <StatusBadge code={n.status} labels={NODE_STATUS} />
                  <span className="tw:text-muted-foreground">{n.packet_count.toLocaleString("vi-VN")} gói · gần nhất {formatDateTime(n.last_seen_at)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
      <DeviceKeyCard gw={gw} pending={write.isPending}
                     onIssue={() => write.mutate({ path: `/admin/gateways/${gw.id}/key`, done: `Đã cấp khóa cho ${gw.id}.` })} />
      <DataPanel title="Batch gần đây" className="tw:mt-4">
        {batches.data?.items.length === 0 && <EmptyPanel title="Chưa có batch nào">Nhật ký giữ 14 ngày.</EmptyPanel>}
        {batches.data && batches.data.items.length > 0 && (
          <Table>
            <TableHeader><TableRow><TableHead>Nhận lúc</TableHead><TableHead>Loại</TableHead><TableHead>HTTP</TableHead><TableHead className="tw:text-right">Nhận / trùng / từ chối</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {batches.data.items.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="tw:tabular-nums">{formatDateTime(b.received_at)}</TableCell><TableCell>{b.kind}</TableCell>
                  <TableCell><StatusBadge code={b.http_status >= 400 ? "error" : "ok"} labels={{ ok: String(b.http_status), error: String(b.http_status) }} /></TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{b.accepted} / {b.duplicates} / {b.rejected}</TableCell>
                  <TableCell className="tw:text-right"><Link className="tw:text-sm tw:font-medium tw:text-primary tw:hover:underline" to={`/admin/telemetry-logs?batch=${b.id}`}>Xem payload</Link></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
    </>
  );
}

/** Một câu mô tả Gateway đang xác thực bằng gì và đang chờ bước nào của việc cấp khóa riêng. */
export function keyStatus(key: GatewayKey): string {
  if (key.confirmed_at) return "Đang dùng khóa riêng; secret chung bị từ chối với Gateway này.";
  if (key.version > 0 && key.delivered_at) return "Đã giao khóa, chờ request ký đầu tiên (đến lúc đó vẫn nhận secret chung).";
  if (key.version > 0 && key.has_claim) return `Đã cấp khóa phiên bản ${key.version}, chờ Gateway lấy khóa ở lần gửi kế tiếp.`;
  if (key.version > 0 && key.claim_window_until) {
    return `Đang chờ Gateway gửi mã nhận khóa (hết hạn ${formatDateTime(key.claim_window_until)}). Gateway cần firmware mới.`;
  }
  if (key.version > 0) return "Cửa sổ nhận mã đã hết hạn mà Gateway chưa gửi mã; bấm Cấp lại khóa để mở lại.";
  if (!key.master_ready) return "Máy chủ chưa đặt GATEWAY_KEY_MASTER: mọi Gateway dùng secret chung.";
  return "Chưa cấp khóa riêng; Gateway đang dùng secret chung.";
}

/** Khóa riêng (HMAC + bộ đếm): trạng thái các bước và nút cấp/cấp lại khóa (chỉ admin, Gateway đang hoạt động). */
function DeviceKeyCard({ gw, pending, onIssue }: { gw: AdminGateway; pending: boolean; onIssue: () => void }) {
  const user = useAuth((st) => st.user);
  const { key } = gw;
  const canIssue = hasRole(user, ["admin"]) && gw.status === "active" && key.master_ready;
  const reissue = key.version > 0;
  return (
    <Card className="tw:mt-4">
      <CardHeader className="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-3">
        <div className="tw:min-w-0">
          <CardTitle>Khóa thiết bị</CardTitle>
          <p className="tw:mt-1 tw:text-sm tw:text-muted-foreground" data-testid="key-status">{keyStatus(key)}</p>
        </div>
        {canIssue && (
          <ConfirmAction
            trigger={<Button variant="outline" size="sm" disabled={pending}><KeyRound aria-hidden="true" /> {reissue ? "Cấp lại khóa" : "Cấp khóa"}</Button>}
            title={`${reissue ? "Cấp lại khóa" : "Cấp khóa"} cho ${gw.id}?`}
            description={reissue
              ? "Khóa cũ hết hiệu lực ngay; Gateway tự lấy khóa mới bằng mã nhận khóa ở lần gửi kế tiếp."
              : key.has_claim
                ? "Gateway lấy khóa bằng mã nhận khóa đã gửi lúc đăng ký."
                : "Mở cửa sổ 30 phút: mã nhận khóa đầu tiên Gateway này gửi lên sẽ được ghi nhận. Chỉ làm khi Gateway đã nạp firmware mới."}
            confirmLabel={reissue ? "Cấp lại khóa" : "Cấp khóa"}
            onConfirm={onIssue}
          />
        )}
      </CardHeader>
      <CardContent>
        <KeyValues items={[
          ["Phiên bản khóa", key.version === 0 ? "Chưa cấp" : key.version],
          ["Mã nhận khóa", key.has_claim ? `Đã có${key.claimed_at ? ` · nhận lúc ${formatDateTime(key.claimed_at)}` : ""}${key.claimed_ip ? ` từ ${key.claimed_ip}` : ""}` : "Chưa có"],
          ["Giao khóa lúc", formatDateTime(key.delivered_at)],
          ["Dùng khóa từ", formatDateTime(key.confirmed_at)],
          ["Bộ đếm gần nhất", key.counter.toLocaleString("vi-VN")],
        ]} />
      </CardContent>
    </Card>
  );
}

function EditGateway({ gw, pending, onSave }: { gw: AdminGateway; pending: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(gw.name);
  const [loc, setLoc] = useState(gw.location_desc ?? "");
  const [pos, setPos] = useState<LatLng>({ lat: gw.latitude, lng: gw.longitude });
  const pairBroken = (pos.lat == null) !== (pos.lng == null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || pairBroken) return;
    onSave({ name: name.trim(), location_desc: loc.trim() || null, latitude: pos.lat, longitude: pos.lng });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Pencil aria-hidden="true" /> Sửa</Button></DialogTrigger>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto">
        <DialogHeader><DialogTitle>Sửa {gw.id}</DialogTitle><DialogDescription>Tên, mô tả vị trí và tọa độ của Gateway.</DialogDescription></DialogHeader>
        <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
          <div className="tw:grid tw:gap-1.5"><Label htmlFor="gwe-name">Tên</Label><Input id="gwe-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!name.trim()} aria-describedby={!name.trim() ? "gwe-name-err" : undefined} />
            {!name.trim() && <p id="gwe-name-err" className="tw:text-sm tw:text-destructive">Nhập tên Gateway.</p>}</div>
          <div className="tw:grid tw:gap-1.5"><Label htmlFor="gwe-loc">Mô tả vị trí</Label><Input id="gwe-loc" value={loc} onChange={(e) => setLoc(e.target.value)} /></div>
          <fieldset className="tw:grid tw:gap-2"><legend className="tw:mb-1 tw:text-sm tw:font-medium">Vị trí trên bản đồ</legend><LocationPicker value={pos} onChange={setPos} /></fieldset>
          {pairBroken && <p className="tw:text-sm tw:text-destructive">Nhập đủ cả vĩ độ và kinh độ (hoặc để trống cả hai).</p>}
          <div className="tw:flex tw:justify-end tw:border-t tw:pt-4"><Button type="submit" disabled={pending}>Lưu</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
