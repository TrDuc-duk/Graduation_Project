import { useQuery } from "@tanstack/react-query";
import {
  Activity, AlertTriangle, ArrowRight, BatteryLow, BellRing, Check, CheckCircle2, Clock, Cpu, Inbox, KeyRound, ListChecks, Pencil,
  Play, Plus, PowerOff, RadioTower, Router, ShieldAlert, Trash2, Wind,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { fetchOverview, fetchStations, publicKeys } from "@/api/public";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AdminNode, AlertPage, AuditLog, Overview, Page } from "@/admin/api/types";
import { Stat, StatusBadge } from "@/admin/components/common";
import { AdminPageHeader, EmptyPanel, ErrorPanel, FLUSH_TABLE, LoadingRows } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { ALERT_KIND, CONNECTIVITY, SEVERITY } from "@/admin/lib/labels";
import { cn } from "@/admin/lib/utils";
import { useScale } from "@/hooks/usePublicData";
import { levelByKey, levelByValue } from "@/lib/aqi";
import { formatAge, formatDayHour, formatNumber } from "@/lib/format";

const TODO = {
  critical_alerts: { icon: BellRing, text: (n: number) => `${n} cảnh báo nghiêm trọng đang mở` },
  pending_devices: { icon: Inbox, text: (n: number) => `${n} thiết bị chờ duyệt` },
  sensor_error: { icon: Cpu, text: (n: number) => `${n} node có cảm biến lỗi` },
  battery_low: { icon: BatteryLow, text: (n: number) => `${n} node pin yếu (< 20 %)` },
  not_forecastable: { icon: AlertTriangle, text: (n: number) => `${n} trạm chưa dự báo được` },
  security_warning: { icon: ShieldAlert, text: (n: number) => `${n} sự kiện bảo mật cần xem (24 giờ)` },
} as const;

const REFRESH_MS = 60_000;
const DEVICE_ROWS = 8;
const LOG_ROWS = 6;

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
const ageS = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 1000 : null);

/**
 * Tổng quan (A2), bố cục theo trang tổng quan của datn-main: hàng chỉ số chính → AQI theo trạm + việc cần làm →
 * tình trạng thiết bị + hoạt động gần đây → chỉ số 24 giờ. Chưa có cảnh báo (M5) nên khối cảnh báo là "Việc cần làm".
 */
export function OverviewPage() {
  const q = useAdminQuery<Overview>("overview", "/admin/overview");
  return (
    <>
      <AdminPageHeader title="Tổng quan" description="Tình trạng hoạt động của toàn bộ hệ thống: thiết bị, chất lượng không khí, dữ liệu và dự báo" />
      {q.isPending && <LoadingRows rows={6} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && <Body data={q.data} />}
    </>
  );
}

function Body({ data }: { data: Overview }) {
  const { devices: d, data_24h: dat } = data;
  const publicOverview = useQuery({ queryKey: publicKeys.overview(), queryFn: ({ signal }) => fetchOverview(signal), refetchInterval: REFRESH_MS });
  const scale = useScale();
  const avg = publicOverview.data?.aqi_avg ?? null;
  const avgLevel = levelByValue(scale.data?.items, avg);
  const open = data.alerts.open;
  const critical = data.alerts.by_severity.critical ?? 0;
  const gwTotal = sum(d.gateways) - (d.gateways.retired ?? 0);
  return (
    <div className="tw:grid tw:gap-4">
      <section aria-label="Chỉ số chính" className="tw:grid tw:grid-cols-1 tw:gap-3 tw:min-[480px]:grid-cols-2 tw:min-[480px]:[&>:last-child]:col-span-2 tw:xl:grid-cols-5 tw:xl:[&>:last-child]:col-span-1">
        <Stat icon={RadioTower} label="Node trực tuyến" value={`${d.node_connectivity.online ?? 0} / ${d.nodes.active ?? 0}`} hint={`${d.public} công khai · ${d.nodes.pending ?? 0} chờ duyệt`} />
        <Stat icon={Router} label="Gateway trực tuyến" value={`${d.gateway_connectivity.online ?? 0} / ${gwTotal}`} hint={`${d.gateways.pending ?? 0} chờ duyệt`} />
        <Stat icon={BellRing} label="Cảnh báo đang mở" value={open} tone={critical ? "danger" : open ? "warn" : undefined}
              hint={open ? `${critical} nghiêm trọng · ${open - critical} mức khác` : "Không có cảnh báo"} />
        <Stat icon={Wind} label="AQI trung bình (giờ)" value={avg == null ? "—" : Math.round(avg)} hint="Các trạm công khai"
              extra={avgLevel && <span className="tw:flex tw:items-start tw:gap-1.5 tw:text-xs tw:font-medium"><span className="tw:mt-1 tw:size-2 tw:shrink-0 tw:rounded-full" style={{ background: avgLevel.color }} aria-hidden="true" />{avgLevel.label}</span>} />
        <Stat icon={Activity} label="Độ phủ dữ liệu giờ" value={dat.coverage_avg == null ? "—" : `${formatNumber(dat.coverage_avg * 100, 0)} %`}
              tone={dat.coverage_avg != null && dat.coverage_avg < 0.5 ? "warn" : undefined} hint={`${dat.hours} giờ đã đóng`} />
      </section>

      <div className="tw:grid tw:grid-cols-1 tw:gap-4 tw:xl:grid-cols-3">
        <AqiByStation className="tw:xl:col-span-2" />
        <RecentAlerts />
      </div>

      <div className="tw:grid tw:grid-cols-1 tw:gap-4 tw:xl:grid-cols-3">
        <DeviceHealth className="tw:xl:col-span-2" />
        <div className="tw:grid tw:content-start tw:gap-4">
          <Todo todo={data.todo} />
          <RecentActivity />
        </div>
      </div>

      <Metrics24h data={data} />
    </div>
  );
}

/** Tiêu đề khối kèm liên kết "Xem tất cả" tới trang chi tiết. */
function SectionCard({ title, icon: Icon, to, className, contentClassName, children }: {
  title: string; icon: typeof Wind; to?: string; className?: string; contentClassName?: string; children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader className="tw:items-center">
        <CardTitle className="tw:flex tw:items-center tw:gap-2"><Icon className="tw:size-4 tw:text-muted-foreground" aria-hidden="true" /> {title}</CardTitle>
        {to && (
          <CardAction className="tw:self-center">
            <Button asChild variant="ghost" size="sm" className="tw:-my-1 tw:text-primary">
              <Link to={to} aria-label={`Xem tất cả: ${title}`}>Xem tất cả <ArrowRight aria-hidden="true" /></Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}

/** AQI giờ của các trạm công khai dạng thanh ngang, trạm ô nhiễm nhất ở trên; màu và nhãn theo thang của backend. */
function AqiByStation({ className }: { className?: string }) {
  const stations = useQuery({ queryKey: publicKeys.stations(), queryFn: ({ signal }) => fetchStations(signal), refetchInterval: REFRESH_MS });
  const scale = useScale();
  const items = [...(stations.data?.items ?? [])].sort((a, b) => (b.hourly?.aqi ?? -1) - (a.hourly?.aqi ?? -1));
  const max = Math.max(100, ...items.map((s) => s.hourly?.aqi ?? 0));
  return (
    <SectionCard title="AQI theo trạm" icon={Wind} to="/admin/nodes?view=map" className={className}>
      {stations.isPending && <LoadingRows rows={3} />}
      {stations.isError && <ErrorPanel message={stations.error.message} onRetry={() => void stations.refetch()} />}
      {stations.data && items.length === 0 && <EmptyPanel icon={Wind} title="Chưa có trạm công khai">Trạm hiện ở đây khi được duyệt và có tọa độ.</EmptyPanel>}
      {items.length > 0 && (
        <ul aria-label="AQI giờ theo trạm" className="tw:grid tw:gap-2.5">
          {items.map((s) => {
            const aqi = s.hourly?.aqi ?? null;
            const level = levelByKey(scale.data?.items, s.hourly?.level) ?? levelByValue(scale.data?.items, aqi);
            return (
              <li key={s.id} className="tw:grid tw:grid-cols-[minmax(0,10rem)_1fr_auto] tw:items-center tw:gap-3 tw:text-sm">
                <span className="tw:truncate" title={`${s.id} · ${s.name}`}><span className="tw:font-medium">{s.id}</span> · {s.name}</span>
                <span className="tw:h-2.5 tw:overflow-hidden tw:rounded-full tw:bg-muted" aria-hidden="true">
                  {aqi != null && <span className="tw:block tw:h-full tw:rounded-full" style={{ width: `${(aqi / max) * 100}%`, background: level?.color ?? "currentColor" }} />}
                </span>
                <span className="tw:flex tw:min-w-28 tw:items-center tw:justify-end tw:gap-2 tw:tabular-nums">
                  {aqi == null ? <span className="tw:text-xs tw:text-muted-foreground">Chưa có AQI giờ</span> : (
                    <>
                      <span className="tw:font-semibold">{aqi}</span>
                      {level && <span className="tw:text-xs tw:text-muted-foreground">{level.label}</span>}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/** Cảnh báo gần đây (đang mở, mới nhất trước); mỗi dòng mở chi tiết trên trang Cảnh báo. */
function RecentAlerts() {
  const q = useAdminQuery<AlertPage>("alerts", "/admin/alerts?status=active&page_size=5");
  return (
    <SectionCard title="Cảnh báo gần đây" icon={BellRing} to="/admin/alerts">
      {q.isPending && <LoadingRows rows={3} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && (
        <p className="tw:flex tw:items-center tw:gap-2 tw:text-sm tw:text-muted-foreground"><CheckCircle2 className="tw:size-4 tw:text-success" aria-hidden="true" /> Không có cảnh báo nào đang mở.</p>
      )}
      {q.data && q.data.items.length > 0 && (
        <ul aria-label="Cảnh báo đang mở" className="tw:grid tw:gap-1">
          {q.data.items.map((a) => (
            <li key={a.id}>
              <Link to={`/admin/alerts?alert=${a.id}`} className="tw:grid tw:gap-1 tw:rounded-md tw:px-2 tw:py-2 tw:text-sm tw:outline-none tw:transition-colors tw:hover:bg-muted/60 tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40">
                <span className="tw:flex tw:items-center tw:gap-2"><StatusBadge code={a.severity} labels={SEVERITY} /><span className="tw:truncate tw:font-medium">{a.rule_name ?? ALERT_KIND[a.kind]}</span></span>
                <span className="tw:truncate tw:text-xs tw:text-muted-foreground">
                  {a.subject_type === "node" ? `${a.station_code} · ${a.node_name}` : a.gateway_id} · {formatAge(ageS(a.opened_at))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** Việc cần làm, mỗi việc dẫn thẳng tới trang xử lý. */
function Todo({ todo }: { todo: Overview["todo"] }) {
  return (
    <SectionCard title="Việc cần làm" icon={ListChecks}>
      {todo.length === 0 ? (
        <p className="tw:flex tw:items-center tw:gap-2 tw:text-sm tw:text-muted-foreground"><CheckCircle2 className="tw:size-4 tw:text-success" aria-hidden="true" /> Không có việc nào cần xử lý.</p>
      ) : (
        <ul className="tw:grid tw:gap-2">
          {todo.map((t) => {
            const { icon: Icon, text } = TODO[t.kind];
            return (
              <li key={t.kind}>
                <Link to={t.target} className="tw:flex tw:min-h-11 tw:items-center tw:gap-3 tw:rounded-md tw:bg-warning-soft/60 tw:px-3 tw:text-sm tw:outline-none tw:transition-colors tw:hover:bg-warning-soft tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40">
                  <Icon className="tw:size-4 tw:shrink-0 tw:text-warning" aria-hidden="true" />
                  <span className="tw:flex-1 tw:font-medium">{text(t.count)}</span>
                  <ArrowRight className="tw:size-4 tw:text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/** Tình trạng thiết bị: các node đang hoạt động với kết nối, pin, lần nhận gần nhất. */
function DeviceHealth({ className }: { className?: string }) {
  const q = useAdminQuery<Page<AdminNode>>("nodes", `/admin/nodes${qs({ status: "active", page_size: DEVICE_ROWS })}`);
  return (
    <SectionCard title="Tình trạng thiết bị" icon={RadioTower} to="/admin/nodes" className={className} contentClassName={FLUSH_TABLE}>
      {q.isPending && <LoadingRows rows={4} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel icon={RadioTower} title="Chưa có node đang hoạt động" />}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow><TableHead>Trạm</TableHead><TableHead>Kết nối</TableHead><TableHead>Pin</TableHead><TableHead className="tw:text-right">Lần cuối</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((n) => (
              <TableRow key={n.id}>
                <TableCell>
                  <Link to={`/admin/nodes/${n.id}`} className="tw:font-medium tw:text-primary tw:hover:underline">{n.station_code} · {n.name}</Link>
                </TableCell>
                <TableCell><StatusBadge code={n.connectivity} labels={CONNECTIVITY} /></TableCell>
                <TableCell><Battery pct={n.battery_pct} /></TableCell>
                <TableCell className="tw:text-right tw:text-muted-foreground">{formatAge(ageS(n.last_seen_at))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

/** Thanh pin + phần trăm (màu theo mức: ≤ 20 % lỗi, ≤ 50 % cảnh báo). */
function Battery({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="tw:text-muted-foreground">—</span>;
  const tone = pct <= 20 ? "tw:bg-destructive" : pct <= 50 ? "tw:bg-warning" : "tw:bg-success";
  return (
    <span className="tw:flex tw:items-center tw:gap-2">
      <span className="tw:h-1.5 tw:w-16 tw:overflow-hidden tw:rounded-full tw:bg-muted" aria-hidden="true">
        <span className={cn("tw:block tw:h-full tw:rounded-full", tone)} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </span>
      <span className="tw:tabular-nums">{pct} %</span>
    </span>
  );
}

const VERB: Record<string, { text: string; icon: typeof Plus }> = {
  create: { text: "tạo", icon: Plus },
  approve: { text: "duyệt", icon: Check },
  update: { text: "sửa", icon: Pencil },
  retire: { text: "ngưng hoạt động", icon: PowerOff },
  delete: { text: "xóa", icon: Trash2 },
  activate: { text: "kích hoạt", icon: Check },
  run: { text: "chạy dự báo", icon: Play },
  retry: { text: "chạy lại", icon: Play },
  change_password: { text: "đổi mật khẩu", icon: KeyRound },
};
const ENTITY: Record<string, string> = { node: "node", gateway: "Gateway", node_sensor: "cảm biến", ml_model: "model", user: "tài khoản", outbox_event: "sự kiện outbox", forecast: "dự báo" };

/** Hoạt động gần đây: các thao tác ghi mới nhất (nhật ký thao tác). */
function RecentActivity() {
  const q = useAdminQuery<Page<AuditLog>>("audit", `/admin/audit-logs${qs({ page_size: LOG_ROWS })}`);
  return (
    <SectionCard title="Hoạt động gần đây" icon={Clock} to="/admin/logs">
      {q.isPending && <LoadingRows rows={4} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data?.items.length === 0 && <EmptyPanel icon={Clock} title="Chưa có thao tác nào" />}
      {q.data && q.data.items.length > 0 && (
        <ul className="tw:grid tw:gap-3">
          {q.data.items.map((l) => {
            const verb = VERB[l.action.split(".").at(-1) ?? ""];
            const Icon = verb?.icon ?? Clock;
            return (
              <li key={l.id} className="tw:flex tw:gap-3 tw:text-sm">
                <span className="tw:grid tw:size-7 tw:shrink-0 tw:place-items-center tw:rounded-md tw:bg-muted tw:text-muted-foreground"><Icon className="tw:size-3.5" aria-hidden="true" /></span>
                <span className="tw:min-w-0">
                  <span className="tw:block tw:truncate">
                    <span className="tw:font-medium">{l.username ?? "hệ thống"}</span>{" "}
                    {verb ? verb.text : l.action} {ENTITY[l.entity_type ?? ""] ?? l.entity_type ?? ""} {l.entity_id ?? ""}
                  </span>
                  <span className="tw:text-xs tw:text-muted-foreground">{formatAge(ageS(l.occurred_at))}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/** Các chỉ số 24 giờ còn lại (dữ liệu, dự báo, hệ thống) gom thành một dải gọn. */
function Metrics24h({ data }: { data: Overview }) {
  const { ingest_24h: ing, data_24h: dat, forecast: f, system: s, devices: d } = data;
  const items: [string, ReactNode, boolean?][] = [
    ["Batch telemetry", `${ing.batches.toLocaleString("vi-VN")} (${ing.error_batches} lỗi · ${ing.stale_batches} nghi cũ)`, ing.error_batches > 0],
    ["Bản ghi nhận / trùng / từ chối", `${ing.accepted.toLocaleString("vi-VN")} / ${ing.duplicates} / ${ing.rejected}`],
    ["Giờ chưa xử lý xong", `${s.pipeline_pending_hours} · ${dat.recompute_queue} chờ tính lại`, s.pipeline_pending_hours > 3],
    ["Cảm biến lỗi / pin yếu", `${d.sensor_error_nodes} / ${d.battery_low_nodes}`, d.sensor_error_nodes + d.battery_low_nodes > 0],
    ["MAE 7 ngày (AQI)", <>{formatNumber(f.mae_7d, 1)}<span className="tw:text-muted-foreground">{f.persistence_mae_7d == null ? ` · ${f.pairs_7d} cặp` : ` · persistence ${formatNumber(f.persistence_mae_7d, 1)} · ${f.pairs_7d} cặp`}</span></>],
    ["Trạm đang dự báo", `${f.nodes}${f.latest_input_hour ? ` · giờ dữ liệu ${formatDayHour(Date.parse(f.latest_input_hour))}` : ""}`],
    ["Model", s.model_loaded ? "Đã nạp" : "Chưa nạp", !s.model_loaded],
    ["Outbox lỗi / sự kiện bảo mật", `${s.outbox_failed} / ${s.security_warning_24h + s.security_critical_24h}${s.outbox_lag_s == null ? "" : ` · trễ ${Math.round(s.outbox_lag_s)} giây`}`, s.outbox_failed > 0 || s.security_critical_24h > 0],
  ];
  return (
    <SectionCard title="Dữ liệu, dự báo và hệ thống (24 giờ)" icon={Activity} to="/admin/system">
      <dl className="tw:grid tw:grid-cols-1 tw:gap-x-6 tw:gap-y-3 tw:sm:grid-cols-2 tw:xl:grid-cols-4">
        {items.map(([k, v, warn]) => (
          <div key={k} className="tw:min-w-0">
            <dt className="tw:text-xs tw:text-muted-foreground">{k}</dt>
            <dd className={cn("tw:text-sm tw:font-medium tw:tabular-nums", warn && "tw:text-warning")}>{v}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}
