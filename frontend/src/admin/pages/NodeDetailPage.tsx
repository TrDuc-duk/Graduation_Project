import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, PowerOff, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { ForecastRun, NodeDetail, Page, Reading } from "@/admin/api/types";
import { hasRole, useAuth } from "@/admin/auth/store";
import { ConfirmAction, KeyValues, Pagination, StatusBadge } from "@/admin/components/common";
import { NodeForm, nodeFormFrom } from "@/admin/components/NodeForm";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/admin/components/ui/dialog";
import { Switch } from "@/admin/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { CONNECTIVITY, ENVIRONMENT, ISSUE_KIND, NODE_STATUS, POWER, RUN_STATUS, SENSOR_HEALTH } from "@/admin/lib/labels";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { formatDateTime, formatNumber } from "@/lib/format";

const SENSOR_NAME: Record<string, string> = { pms7003: "PMS7003 (bụi)", aht10: "AHT10 (nhiệt độ, độ ẩm)", ccs811: "CCS811 (eCO₂, TVOC)" };
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");

/** Chi tiết node (A5): thông tin + sửa, cảm biến, pin, chu kỳ, vùng phủ, dữ liệu thô, dự báo, ngưng hoạt động/xóa. */
export function NodeDetailPage() {
  const id = Number(useParams().id);
  const node = useAdminQuery<NodeDetail>("nodes", `/admin/nodes/${id}`);
  if (node.isPending) return <LoadingRows rows={8} />;
  if (node.isError) return <ErrorPanel message={node.error.message} onRetry={() => void node.refetch()} />;
  return <Detail node={node.data} />;
}

function Detail({ node: n }: { node: NodeDetail }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const [edit, setEdit] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const write = useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: string; body?: unknown; done: string; after?: () => void }) =>
      adminRequest(path, { method, body }),
    onSuccess: (_, v) => {
      void client.invalidateQueries({ queryKey: adminKeys.all });
      setNotice(v.done);
      v.after?.();
    },
  });
  const canDelete = hasRole(user, ["admin"]) && !n.first_data_at && n.status !== "retired";
  return (
    <>
      <AdminPageHeader
        back={{ to: "/admin/nodes", label: "Danh sách node" }}
        title={`${n.station_code} · ${n.name}`}
        description={<span className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">{n.device_code} · địa chỉ LoRa {n.lora_addr}<StatusBadge code={n.status} labels={NODE_STATUS} /><StatusBadge code={n.connectivity} labels={CONNECTIVITY} />{n.is_simulated && <StatusBadge code="info" labels={{ info: "Mô phỏng" }} />}</span>}
        actions={
          <>
            <Dialog open={edit} onOpenChange={setEdit}>
              <DialogTrigger asChild><Button variant="outline" size="sm"><Pencil aria-hidden="true" /> Sửa thông tin</Button></DialogTrigger>
              <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto tw:sm:max-w-2xl">
                <DialogHeader>
                  <DialogTitle>Sửa {n.station_code}</DialogTitle>
                  <DialogDescription>Đổi tọa độ được ghi vào nhật ký thao tác (di dời trạm).</DialogDescription>
                </DialogHeader>
                <NodeForm initial={nodeFormFrom(n)} submitLabel="Lưu" pending={write.isPending} serverError={write.isError ? errorText(write.error) : null}
                          onSubmit={(body) => write.mutate({ path: `/admin/nodes/${n.id}`, method: "PATCH", body, done: "Đã lưu thông tin trạm.", after: () => setEdit(false) })} />
              </DialogContent>
            </Dialog>
            {n.status !== "retired" && (
              <ConfirmAction trigger={<Button variant="outline" size="sm"><PowerOff aria-hidden="true" /> Ngưng hoạt động</Button>}
                             title={`Ngưng hoạt động ${n.station_code}?`} description="Dữ liệu được giữ; trạm rời trang công khai; địa chỉ LoRa được cấp lại sau thời gian cách ly."
                             confirmLabel="Ngưng hoạt động" destructive
                             onConfirm={() => write.mutate({ path: `/admin/nodes/${n.id}/retire`, done: `Đã ngưng hoạt động ${n.station_code}.` })} />
            )}
            {canDelete && (
              <ConfirmAction trigger={<Button variant="outline" size="sm" className="tw:border-destructive/40 tw:text-destructive tw:hover:bg-danger-soft tw:hover:text-destructive"><Trash2 aria-hidden="true" /> Xóa</Button>}
                             title={`Xóa hẳn ${n.station_code}?`} description="Chỉ xóa được node chưa từng có dữ liệu. Thao tác không hoàn tác."
                             confirmLabel="Xóa hẳn" destructive
                             onConfirm={() => write.mutate({ path: `/admin/nodes/${n.id}`, method: "DELETE", done: "Đã xóa node.", after: () => navigate("/admin/nodes") })} />
            )}
          </>
        }
      />
      <Notice message={notice} />
      {write.isError && !edit && <div className="tw:mb-4"><ErrorPanel message={errorText(write.error)} /></div>}

      <div className="tw:grid tw:grid-cols-1 tw:gap-4 tw:xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Thông tin trạm</CardTitle></CardHeader>
          <CardContent>
            <KeyValues items={[
              ["Khu vực", n.district], ["Địa chỉ", n.address],
              ["Tọa độ", n.latitude == null ? "Chưa có (không lên trang công khai)" : `${n.latitude}, ${n.longitude}`],
              ["Môi trường", ENVIRONMENT[n.environment]], ["Nguồn điện", POWER[n.power_source]],
              ["Công khai / dự báo", `${n.is_public ? "Có" : "Không"} / ${n.forecast_enabled ? "Có" : "Không"}`],
              ["Chu kỳ kỳ vọng / đo được / dùng", `${formatNumber(n.expected_interval_s, 0)} / ${formatNumber(n.observed_interval_s, 0)} / ${formatNumber(n.effective_interval_s, 0)} giây${n.interval_locked ? " (khóa)" : ""}`],
              ["Pin", n.battery_pct == null ? "—" : `${n.battery_pct} %`],
              ["Mất gói 24 giờ", n.lost_packets_24h],
              ["Nhận gần nhất", formatDateTime(n.last_seen_at)],
              ["Số đo gần nhất", formatDateTime(n.last_measurement_at)],
              ["Dữ liệu đầu tiên", formatDateTime(n.first_data_at)],
            ]} />
          </CardContent>
        </Card>
        <Sensors node={n} onToggle={(sensor, enabled) => write.mutate({ path: `/admin/nodes/${n.id}/sensors/${sensor}`, method: "PATCH", body: { enabled }, done: `Đã ${enabled ? "bật" : "tắt"} ${SENSOR_NAME[sensor]}.` })} />
        <Battery nodeId={n.id} />
        <Coverage node={n} />
        <ForecastRuns nodeId={n.id} />
      </div>
      <Readings nodeId={n.id} />
    </>
  );
}

function Sensors({ node, onToggle }: { node: NodeDetail; onToggle: (sensor: string, enabled: boolean) => void }) {
  return (
    <Card>
      <CardHeader><CardTitle>Cảm biến</CardTitle><CardDescription>Tắt cảm biến hỏng để số đo của nó không gây cảnh báo.</CardDescription></CardHeader>
      <CardContent>
        {node.sensors.length === 0 ? <EmptyPanel title="Chưa có số đo của cảm biến nào" /> : (
          <ul className="tw:grid tw:divide-y">
            {node.sensors.map((s) => (
              <li key={s.sensor} className="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-2 tw:py-3 tw:first:pt-0 tw:last:pb-0">
                <span>
                  <span className="tw:font-medium">{SENSOR_NAME[s.sensor] ?? s.sensor}</span>{" "}
                  <StatusBadge code={s.health} labels={SENSOR_HEALTH} />
                  <span className="tw:block tw:text-xs tw:text-muted-foreground">Lỗi liên tiếp {s.error_streak} · tốt gần nhất {formatDateTime(s.last_ok_at)}</span>
                </span>
                <label className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
                  <Switch checked={s.enabled} onCheckedChange={(c) => onToggle(s.sensor, c)} aria-label={`Bật ${SENSOR_NAME[s.sensor] ?? s.sensor}`} /> {s.enabled ? "Đang bật" : "Đang tắt"}
                </label>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Battery({ nodeId }: { nodeId: number }) {
  const q = useAdminQuery<{ time: string[]; battery: number[]; resolution: string }>("nodes", `/admin/nodes/${nodeId}/battery`);
  return (
    <Card>
      <CardHeader><CardTitle>Pin 7 ngày</CardTitle><CardDescription>Trung bình theo giờ, từ số đo dùng được.</CardDescription></CardHeader>
      <CardContent>
        {q.isPending && <LoadingRows rows={2} />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data && (
          <SeriesChart title="Pin" emptyText="Chưa có số đo pin" series={[{ name: "Pin", unit: "%", color: "#15803d", axis: 0, digits: 0,
            points: q.data.time.map((t, i) => [Date.parse(t), q.data.battery[i]]) }]} />
        )}
      </CardContent>
    </Card>
  );
}

function Coverage({ node }: { node: NodeDetail }) {
  const q = useAdminQuery<{ radius_m: number; has_position: boolean; gateways: { id: string; name: string; status: string; distance_m: number }[] }>("nodes", `/admin/nodes/${node.id}/coverage`);
  return (
    <Card>
      <CardHeader><CardTitle>Gateway phủ sóng</CardTitle><CardDescription>Gateway có tọa độ trong 800 m và Gateway đã thực sự chuyển tiếp gói.</CardDescription></CardHeader>
      <CardContent className="tw:grid tw:gap-3 tw:text-sm">
        {q.data && !q.data.has_position && <p className="tw:text-muted-foreground">Node chưa có tọa độ nên chưa tính được vùng phủ.</p>}
        {q.data?.gateways.map((g) => (
          <p key={g.id}><Link className="tw:font-medium tw:text-primary tw:hover:underline" to={`/admin/gateways/${g.id}`}>{g.id}</Link> · {g.name} · cách {formatNumber(g.distance_m, 0)} m</p>
        ))}
        {q.data?.has_position && q.data.gateways.length === 0 && <p className="tw:text-muted-foreground">Không có Gateway nào trong {q.data.radius_m} m.</p>}
        <div>
          <p className="tw:mb-1 tw:font-medium">Đã chuyển tiếp</p>
          {node.gateways.length === 0 ? <p className="tw:text-muted-foreground">Chưa có.</p> : node.gateways.map((g) => (
            <p key={g.gateway_id}>{g.gateway_id} · {g.packet_count.toLocaleString("vi-VN")} gói · gần nhất {formatDateTime(g.last_seen_at)}</p>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function ForecastRuns({ nodeId }: { nodeId: number }) {
  const q = useAdminQuery<Page<ForecastRun>>("forecast", `/admin/forecast/runs${qs({ node_id: nodeId, page_size: 5 })}`);
  return (
    <Card>
      <CardHeader><CardTitle>Dự báo gần đây</CardTitle></CardHeader>
      <CardContent>
        {q.isPending && <LoadingRows rows={2} />}
        {q.data && q.data.items.length === 0 && <p className="tw:text-sm tw:text-muted-foreground">Chưa có lần chạy dự báo.</p>}
        {q.data && q.data.items.length > 0 && (
          <ul className="tw:grid tw:divide-y tw:text-sm">
            {q.data.items.map((r) => (
              <li key={r.id} className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:py-2 tw:first:pt-0 tw:last:pb-0">
                <StatusBadge code={r.status} labels={RUN_STATUS} /> {formatDateTime(r.input_hour)} · {ISSUE_KIND[r.issue_kind]}
                {r.eta_hours != null && <span className="tw:text-muted-foreground">· đủ dữ liệu sau khoảng {r.eta_hours} giờ</span>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const PAGE = 50;

function Readings({ nodeId }: { nodeId: number }) {
  const [page, setPage] = useState(1);
  const [params] = useSearchParams(); // từ heatmap độ phủ: ?from=&to= của một giờ
  const from = params.get("from");
  const to = params.get("to");
  const q = useAdminQuery<Page<Reading>>("nodes", `/admin/nodes/${nodeId}/readings${qs({ page, page_size: PAGE, from, to })}`);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (from && q.data) ref.current?.scrollIntoView?.({ block: "start" }); // mở từ heatmap: cuộn tới bảng dữ liệu thô
  }, [from, q.data]);
  const title = from && to ? `Dữ liệu thô ${formatDateTime(from)} – ${formatDateTime(to)}` : "Dữ liệu thô 24 giờ";
  return (
    <div ref={ref}>
    <DataPanel title={title} description="Mọi bản ghi kể cả bản bị loại khỏi tổng hợp, kèm cờ chất lượng (hàng chữ xám là bản bị loại)." className="tw:mt-4"
               footer={q.data && q.data.items.length > 0 && <Pagination page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />}>
      {q.isPending && <LoadingRows />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && q.data.items.length === 0 && <EmptyPanel title={from ? "Không có số đo trong khoảng này" : "Không có số đo trong 24 giờ qua"} />}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Đo lúc</TableHead><TableHead>Gateway</TableHead><TableHead className="tw:text-right">PM2.5</TableHead>
              <TableHead className="tw:text-right">PM10</TableHead><TableHead className="tw:text-right">Nhiệt độ</TableHead>
              <TableHead className="tw:text-right">Độ ẩm</TableHead><TableHead className="tw:text-right">AQI</TableHead>
              <TableHead className="tw:text-right">Pin</TableHead><TableHead>Cờ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((r) => (
              <TableRow key={`${r.id}-${r.measured_at}`} className={r.qc.length ? "tw:text-muted-foreground" : undefined}>
                <TableCell className="tw:tabular-nums">{formatDateTime(r.measured_at)}</TableCell><TableCell>{r.gateway_id}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.pm25)}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.pm10)}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.temperature)}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.humidity)}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{r.aqi_instant ?? "—"}</TableCell>
                <TableCell className="tw:text-right tw:tabular-nums">{r.battery ?? "—"}</TableCell>
                <TableCell className="tw:font-mono tw:text-xs">{r.qc.join(", ") || "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataPanel>
    </div>
  );
}
