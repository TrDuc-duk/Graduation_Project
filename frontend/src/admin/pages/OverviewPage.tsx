import { AlertTriangle, ArrowRight, BatteryLow, Cpu, Inbox, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { useAdminQuery } from "@/admin/api/hooks";
import type { Overview } from "@/admin/api/types";
import { Stat } from "@/admin/components/common";
import { AdminPageHeader, ErrorPanel, LoadingRows } from "@/admin/components/states";
import { Card, CardContent, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { formatDayHour, formatNumber } from "@/lib/format";

const TODO = {
  pending_devices: { icon: Inbox, text: (n: number) => `${n} thiết bị chờ duyệt` },
  sensor_error: { icon: Cpu, text: (n: number) => `${n} node có cảm biến lỗi` },
  battery_low: { icon: BatteryLow, text: (n: number) => `${n} node pin yếu (< 20 %)` },
  not_forecastable: { icon: AlertTriangle, text: (n: number) => `${n} trạm chưa dự báo được` },
  security_warning: { icon: ShieldAlert, text: (n: number) => `${n} sự kiện bảo mật cần xem (24 giờ)` },
} as const;

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

/** Tổng quan (A2): chỉ số chính và việc cần làm, mỗi việc dẫn thẳng tới trang xử lý. Chưa có cảnh báo (M5). */
export function OverviewPage() {
  const q = useAdminQuery<Overview>("overview", "/admin/overview");
  return (
    <>
      <AdminPageHeader title="Tổng quan" description="Thiết bị, dữ liệu 24 giờ, dự báo và sức khỏe hệ thống" />
      {q.isPending && <LoadingRows rows={6} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && <Body data={q.data} />}
    </>
  );
}

function Body({ data }: { data: Overview }) {
  const { devices: d, ingest_24h: ing, data_24h: dat, forecast: f, system: s } = data;
  return (
    <div className="tw:grid tw:gap-5">
      <Card>
        <CardHeader>
          <CardTitle>Việc cần làm</CardTitle>
        </CardHeader>
        <CardContent>
          {data.todo.length === 0 ? (
            <p className="tw:text-sm tw:text-muted-foreground">Không có việc nào cần xử lý.</p>
          ) : (
            <ul className="tw:grid tw:gap-2">
              {data.todo.map((t) => {
                const { icon: Icon, text } = TODO[t.kind];
                return (
                  <li key={t.kind}>
                    <Link to={t.target} className="tw:flex tw:min-h-11 tw:items-center tw:gap-3 tw:rounded-md tw:border tw:px-3 tw:text-sm tw:transition-colors tw:hover:bg-muted">
                      <Icon className="tw:size-4 tw:text-warning" aria-hidden="true" />
                      <span className="tw:flex-1">{text(t.count)}</span>
                      <ArrowRight className="tw:size-4 tw:text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <section aria-label="Thiết bị" className="tw:grid tw:grid-cols-2 tw:gap-3 tw:lg:grid-cols-4">
        <Stat label="Node đang hoạt động" value={d.nodes.active ?? 0} hint={`${d.node_connectivity.online ?? 0} trực tuyến · ${d.public} công khai`} />
        <Stat label="Node chờ duyệt" value={d.nodes.pending ?? 0} tone={d.nodes.pending ? "warn" : undefined} />
        <Stat label="Gateway" value={sum(d.gateways)} hint={`${d.gateway_connectivity.online ?? 0} trực tuyến · ${d.gateways.pending ?? 0} chờ duyệt`} />
        <Stat label="Cảm biến lỗi / pin yếu" value={`${d.sensor_error_nodes} / ${d.battery_low_nodes}`} tone={d.sensor_error_nodes || d.battery_low_nodes ? "warn" : undefined} />
      </section>

      <section aria-label="Dữ liệu 24 giờ" className="tw:grid tw:grid-cols-2 tw:gap-3 tw:lg:grid-cols-4">
        <Stat label="Batch telemetry 24 giờ" value={ing.batches.toLocaleString("vi-VN")} hint={`${ing.error_batches} lỗi · ${ing.stale_batches} nghi dữ liệu cũ`} />
        <Stat label="Bản ghi nhận / từ chối" value={`${ing.accepted.toLocaleString("vi-VN")} / ${ing.rejected}`} hint={`${ing.duplicates} bản trùng`} />
        <Stat label="Độ phủ dữ liệu giờ" value={dat.coverage_avg == null ? "—" : `${formatNumber(dat.coverage_avg * 100, 0)} %`} hint={`${dat.hours} giờ đã đóng · ${dat.recompute_queue} chờ tính lại`} />
        <Stat label="Giờ chưa xử lý xong" value={s.pipeline_pending_hours} hint="Đường ống theo giờ" tone={s.pipeline_pending_hours > 3 ? "warn" : undefined} />
      </section>

      <section aria-label="Dự báo và hệ thống" className="tw:grid tw:grid-cols-2 tw:gap-3 tw:lg:grid-cols-4">
        <Stat label="MAE 7 ngày (AQI)" value={formatNumber(f.mae_7d, 1)} hint={f.persistence_mae_7d == null ? `${f.pairs_7d} cặp đối chiếu` : `persistence ${formatNumber(f.persistence_mae_7d, 1)} · ${f.pairs_7d} cặp`} />
        <Stat label="Trạm đang dự báo" value={f.nodes} hint={f.latest_input_hour ? `Giờ dữ liệu mới nhất ${formatDayHour(Date.parse(f.latest_input_hour))}` : "Chưa có lần chạy"} />
        <Stat label="Model" value={s.model_loaded ? "Đã nạp" : "Chưa nạp"} tone={s.model_loaded ? "ok" : "danger"} />
        <Stat label="Outbox lỗi / sự kiện bảo mật" value={`${s.outbox_failed} / ${s.security_warning_24h + s.security_critical_24h}`} tone={s.outbox_failed || s.security_critical_24h ? "danger" : undefined} hint={s.outbox_lag_s == null ? "Outbox không trễ" : `Outbox trễ ${Math.round(s.outbox_lag_s)} giây`} />
      </section>
    </div>
  );
}
