import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Inbox, RadioTower, Router, Trash2, X } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { useAdminQuery } from "@/admin/api/hooks";
import type { Pending } from "@/admin/api/types";
import { ConfirmAction, JsonBlock } from "@/admin/components/common";
import { type LatLng, LocationPicker } from "@/admin/components/LocationPicker";
import { NodeForm, nodeFormFrom } from "@/admin/components/NodeForm";
import { AdminPageHeader, EmptyPanel, ErrorPanel, FLUSH_TABLE, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/admin/components/ui/dialog";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { formatDateTime } from "@/lib/format";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");

/** Gọi API ghi; xong thì làm mới toàn bộ cache Admin (danh sách chờ, node, Gateway, tổng quan) và báo kết quả. */
function useAction(onDone: (msg: string) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: string; body?: unknown; done: string }) =>
      adminRequest(path, { method, body }),
    onSuccess: (_, v) => {
      void client.invalidateQueries({ queryKey: adminKeys.all });
      onDone(v.done);
    },
  });
}

/** Chờ duyệt (A3): Gateway/node lạ kèm lần thấy, số bản ghi (đang cách ly), IP, payload mẫu; duyệt hoặc từ chối. */
export function PendingPage() {
  const q = useAdminQuery<Pending>("pending", "/admin/devices/pending");
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction(setNotice);
  return (
    <>
      <AdminPageHeader title="Thiết bị chờ duyệt" description="Dữ liệu qua Gateway chưa duyệt bị cách ly; duyệt xong thì được tính vào dữ liệu giờ và dự báo." />
      <Notice message={notice} />
      {action.isError && <div className="tw:mb-4"><ErrorPanel message={errorText(action.error)} /></div>}
      {q.isPending && <LoadingRows />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && q.data.gateways.length === 0 && q.data.nodes.length === 0 && (
        <Card><EmptyPanel icon={Inbox} title="Không có thiết bị chờ duyệt">Thiết bị lạ gửi dữ liệu sẽ xuất hiện ở đây.</EmptyPanel></Card>
      )}
      {q.data && q.data.gateways.length > 0 && (
        <Card className="tw:mb-5">
          <CardHeader>
            <CardTitle className="tw:flex tw:items-center tw:gap-2"><Router className="tw:size-4" aria-hidden="true" /> Gateway <span className="tw:text-sm tw:font-normal tw:text-muted-foreground">({q.data.gateways.length})</span></CardTitle>
          </CardHeader>
          <CardContent className="tw:grid tw:gap-4">
            {q.data.gateways.map((g) => (
              <article key={g.id} className="tw:grid tw:gap-3 tw:rounded-md tw:border tw:p-4">
                <header className="tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-2">
                  <div>
                    <h2 className="tw:font-semibold">{g.id} · {g.name}</h2>
                    <p className="tw:text-sm tw:text-muted-foreground">
                      Thấy lần đầu {formatDateTime(g.first_data_at ?? g.created_at)} · gần nhất {formatDateTime(g.last_seen_at)} · IP {g.last_ip ?? "—"} ·{" "}
                      {g.records.toLocaleString("vi-VN")} bản ghi đang cách ly · {g.sends_msg_id === false ? "firmware không gửi msg_id" : "có msg_id"}
                    </p>
                  </div>
                  <div className="tw:flex tw:gap-2">
                    <ApproveGateway gatewayId={g.id} name={g.name} locationDesc={g.location_desc} pending={action.isPending}
                                    onApprove={(body) => action.mutate({ path: `/admin/gateways/${g.id}/approve`, body, done: `Đã duyệt Gateway ${g.id}.` })} />
                    <ConfirmAction
                      trigger={<Button variant="outline" size="sm"><X aria-hidden="true" /> Từ chối</Button>}
                      title={`Từ chối Gateway ${g.id}?`}
                      description="Gateway chuyển sang Tạm dừng; dữ liệu nó gửi sau đó bị bỏ. Có thể duyệt lại sau."
                      confirmLabel="Từ chối"
                      destructive
                      onConfirm={() => action.mutate({ path: `/admin/gateways/${g.id}`, method: "PATCH", body: { status: "disabled" }, done: `Đã tạm dừng Gateway ${g.id}.` })}
                    />
                  </div>
                </header>
                {g.sample_payload != null && (
                  <details>
                    <summary className="tw:cursor-pointer tw:text-sm tw:text-muted-foreground tw:hover:text-foreground">Payload mẫu (đã bỏ secret)</summary>
                    <JsonBlock value={g.sample_payload} />
                  </details>
                )}
              </article>
            ))}
          </CardContent>
        </Card>
      )}
      {q.data && q.data.nodes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="tw:flex tw:items-center tw:gap-2"><RadioTower className="tw:size-4" aria-hidden="true" /> Node <span className="tw:text-sm tw:font-normal tw:text-muted-foreground">({q.data.nodes.length})</span></CardTitle>
            <CardDescription>Đặt tên, vị trí và thông tin trạm khi duyệt; node chỉ lên trang công khai khi có tọa độ.</CardDescription>
          </CardHeader>
          <CardContent className={FLUSH_TABLE}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mã</TableHead>
                  <TableHead>Gateway</TableHead>
                  <TableHead>Thấy lần đầu</TableHead>
                  <TableHead>Số đo gần nhất</TableHead>
                  <TableHead className="tw:text-right">Bản ghi</TableHead>
                  <TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.nodes.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell><span className="tw:font-medium">{n.station_code}</span> · {n.device_code}</TableCell>
                    <TableCell>{n.last_gateway_id ?? n.home_gateway_id ?? "—"}</TableCell>
                    <TableCell>{formatDateTime(n.first_data_at)}</TableCell>
                    <TableCell>{formatDateTime(n.last_measured_at)}</TableCell>
                    <TableCell className="tw:text-right tw:tabular-nums">{n.records.toLocaleString("vi-VN")}</TableCell>
                    <TableCell><div className="tw:flex tw:justify-end tw:gap-2">
                      <ApproveNode label={`${n.station_code} · ${n.device_code}`} name={n.name} pending={action.isPending}
                                   error={action.isError ? errorText(action.error) : null}
                                   onApprove={(body) => action.mutate({ path: `/admin/nodes/${n.id}/approve`, body, done: `Đã duyệt ${n.station_code}.` })} />
                      <ConfirmAction
                        trigger={<Button variant="outline" size="sm" aria-label={`Từ chối ${n.station_code}`}><Trash2 aria-hidden="true" /> Từ chối</Button>}
                        title={`Từ chối node ${n.station_code}?`}
                        description="Node chuyển sang Ngưng hoạt động, dữ liệu được giữ; địa chỉ LoRa được cấp lại sau thời gian cách ly."
                        confirmLabel="Ngưng hoạt động"
                        destructive
                        onConfirm={() => action.mutate({ path: `/admin/nodes/${n.id}/retire`, done: `Đã ngưng hoạt động ${n.station_code}.` })}
                      />
                    </div></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function ApproveGateway({ gatewayId, name, locationDesc, pending, onApprove }: {
  gatewayId: string; name: string; locationDesc: string | null; pending: boolean; onApprove: (body: Record<string, unknown>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(name);
  const [loc, setLoc] = useState(locationDesc ?? "");
  const [pos, setPos] = useState<LatLng>({ lat: null, lng: null });
  const submit = () => {
    const body: Record<string, unknown> = { name: n.trim() || name, location_desc: loc.trim() || null };
    if (pos.lat != null && pos.lng != null) Object.assign(body, { latitude: pos.lat, longitude: pos.lng });
    onApprove(body);
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm"><Check aria-hidden="true" /> Duyệt</Button>
      </DialogTrigger>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Duyệt Gateway {gatewayId}</DialogTitle>
          <DialogDescription>Dữ liệu đã nhận qua Gateway này sẽ hết cách ly và các giờ liên quan được tính lại.</DialogDescription>
        </DialogHeader>
        <div className="tw:grid tw:gap-4">
          <div className="tw:grid tw:gap-1.5"><Label htmlFor="gw-name">Tên</Label><Input id="gw-name" value={n} onChange={(e) => setN(e.target.value)} /></div>
          <div className="tw:grid tw:gap-1.5"><Label htmlFor="gw-loc">Mô tả vị trí</Label><Input id="gw-loc" value={loc} onChange={(e) => setLoc(e.target.value)} /></div>
          <fieldset className="tw:grid tw:gap-2">
            <legend className="tw:mb-1 tw:text-sm tw:font-medium">Vị trí trên bản đồ (tùy chọn)</legend>
            <LocationPicker value={pos} onChange={setPos} />
          </fieldset>
          <div className="tw:flex tw:justify-end tw:border-t tw:pt-4">
            <Button onClick={submit} disabled={pending || (pos.lat == null) !== (pos.lng == null)}>Duyệt Gateway</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ApproveNode({ label, name, pending, error, onApprove }: {
  label: string; name: string; pending: boolean; error: string | null; onApprove: (body: Record<string, unknown>) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" aria-label={`Duyệt ${label}`}><Check aria-hidden="true" /> Duyệt</Button>
      </DialogTrigger>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto tw:sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Duyệt node {label}</DialogTitle>
          <DialogDescription>Thông tin trạm hiển thị trên trang công khai và trợ lý.</DialogDescription>
        </DialogHeader>
        <NodeForm initial={nodeFormFrom({ name })} submitLabel="Duyệt node" pending={pending} serverError={error}
                  onSubmit={(body) => { onApprove(body); setOpen(false); }} />
      </DialogContent>
    </Dialog>
  );
}
