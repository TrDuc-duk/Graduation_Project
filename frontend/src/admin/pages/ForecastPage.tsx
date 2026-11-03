import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, RefreshCw, Upload } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AccuracyRow, ComparePoint, MlModel, NodeRunStatus } from "@/admin/api/types";
import { hasRole, useAuth } from "@/admin/auth/store";
import { ConfirmAction, NativeSelect, StatusBadge } from "@/admin/components/common";
import { AdminPageHeader, EmptyPanel, ErrorPanel, FLUSH_TABLE, LoadingRows, Notice } from "@/admin/components/states";
import { Badge } from "@/admin/components/ui/badge";
import { Button } from "@/admin/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { MODEL_STATUS, RUN_STATUS } from "@/admin/lib/labels";
import { cn } from "@/admin/lib/utils";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { formatDateTime, formatNumber } from "@/lib/format";

export const CSV_MAX_BYTES = 5 * 1024 * 1024; // backend_design 8.7
const HORIZONS = Array.from({ length: 24 }, (_, i) => (i + 1) * 3);
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");

/** AI / Dự báo (A6): model, trạng thái từng trạm + chạy ngay, độ chính xác theo mốc, so sánh, dự báo từ CSV. */
export function ForecastPage() {
  return (
    <>
      <AdminPageHeader title="AI / Dự báo" description="Model XGBoost dự báo AQI 3–72 giờ; độ chính xác đo trên dữ liệu thật của trạm" />
      <div className="tw:grid tw:gap-4">
        <Models />
        <StationStatus />
        <Accuracy />
        <Compare />
        <PredictCsv />
      </div>
    </>
  );
}

function Models() {
  const client = useQueryClient();
  const isAdmin = hasRole(useAuth((s) => s.user), ["admin"]);
  const q = useAdminQuery<{ items: MlModel[]; loaded_sha256: string | null }>("forecast", "/admin/models");
  const act = useMutation({
    mutationFn: (path: string) => adminRequest(path, { method: "POST" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: adminKeys.all }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Model</CardTitle>
        <CardDescription>Mỗi phiên bản là một thư mục; quét lại sau khi chép phiên bản mới, rồi kích hoạt (chỉ quản trị viên).</CardDescription>
        {isAdmin && (
          <CardAction>
            <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => act.mutate("/admin/models/rescan")}>
              <RefreshCw aria-hidden="true" /> Quét model
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="tw:grid tw:gap-3">
        {act.isError && <ErrorPanel message={errorText(act.error)} />}
        {q.isPending && <LoadingRows rows={2} />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Chưa có model">Chép thư mục model vào MODEL_DIR rồi bấm "Quét model".</EmptyPanel>}
        {q.data?.items.map((m) => {
          const h3 = m.metrics["3"] ?? {};
          const h24 = m.metrics["24"] ?? {};
          return (
            <article key={m.id} className={cn("tw:flex tw:flex-wrap tw:items-start tw:justify-between tw:gap-3 tw:rounded-md tw:border tw:p-4", m.is_active && "tw:border-primary/40 tw:bg-primary-soft/50")}>
              <div className="tw:grid tw:gap-1 tw:text-sm">
                <p className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:font-semibold">
                  {m.dir_name} {m.is_active && <Badge>Đang dùng</Badge>} <StatusBadge code={m.status} labels={MODEL_STATUS} />
                </p>
                <p className="tw:text-muted-foreground">
                  Phiên bản {m.model_version} · {m.nan_policy} · {m.horizons.length} mốc ({m.horizons[0]}–{m.horizons.at(-1)} giờ) · cần {m.required_history_hours} giờ lịch sử · {m.feature_count} feature
                </p>
                <p className="tw:text-muted-foreground">
                  MAE kiểm thử lúc train: +3 giờ {formatNumber(h3.test_mae, 1)} · +24 giờ {formatNumber(h24.test_mae, 1)} · SHA {m.bundle_sha256.slice(0, 12)}…
                  {q.data.loaded_sha256 === m.bundle_sha256 && " · tiến trình này đang nạp"}
                </p>
                {m.status_reason && <p className="tw:text-destructive">{m.status_reason}</p>}
              </div>
              {isAdmin && !m.is_active && m.status === "available" && (
                <ConfirmAction trigger={<Button size="sm">Kích hoạt</Button>} title={`Kích hoạt ${m.dir_name}?`}
                               description="Mọi tiến trình nạp lại phiên bản này; các lần dự báo sau dùng model mới. Có thể quay lại bằng cách kích hoạt bản cũ."
                               confirmLabel="Kích hoạt" onConfirm={() => act.mutate(`/admin/models/${m.id}/activate`)} />
              )}
            </article>
          );
        })}
      </CardContent>
    </Card>
  );
}

function StationStatus() {
  const client = useQueryClient();
  const q = useAdminQuery<{ items: NodeRunStatus[] }>("forecast", "/admin/forecast/runs?latest=true");
  const [notice, setNotice] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (nodeId: number | null) =>
      adminRequest<{ input_hour: string; items: { station_code: string; status: string }[] }>("/admin/forecast/run", { method: "POST", body: nodeId ? { node_id: nodeId } : {} }),
    onSuccess: (r) => {
      setNotice(`Đã chạy cho giờ ${formatDateTime(r.input_hour)}: ${r.items.map((i) => `${i.station_code} ${RUN_STATUS[i.status] ?? i.status}`).join(", ")}.`);
      void client.invalidateQueries({ queryKey: [...adminKeys.all, "forecast"] });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trạng thái từng trạm</CardTitle>
        <CardDescription>Theo lần chạy gần nhất. "Chạy ngay" dự báo cho giờ dữ liệu mới nhất đã đóng (mỗi trạm tối đa 1 lần/phút).</CardDescription>
        <CardAction>
          <Button size="sm" disabled={run.isPending} onClick={() => run.mutate(null)}>
            <Play aria-hidden="true" /> Chạy ngay tất cả
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className={cn("tw:grid tw:gap-3", FLUSH_TABLE)}>
        <Notice message={notice} />
        {run.isError && <ErrorPanel message={errorText(run.error)} />}
        {q.isPending && <LoadingRows rows={3} />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Chưa có trạm nào bật dự báo" />}
        {q.data && q.data.items.length > 0 && (
          <Table>
            <TableHeader><TableRow><TableHead>Trạm</TableHead><TableHead>Kết quả</TableHead><TableHead>Giờ dữ liệu</TableHead><TableHead>Ghi chú</TableHead><TableHead><span className="tw:sr-only">Thao tác</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {q.data.items.map((s) => (
                <TableRow key={s.node_id}>
                  <TableCell className="tw:font-medium">{s.station_code} · {s.name}{s.is_simulated ? " (mô phỏng)" : ""}</TableCell>
                  <TableCell>{s.run ? <StatusBadge code={s.run.status} labels={RUN_STATUS} /> : "Chưa chạy"}</TableCell>
                  <TableCell>{formatDateTime(s.run?.input_hour)}</TableCell>
                  <TableCell className="tw:text-sm tw:text-muted-foreground">
                    {s.run?.eta_hours != null ? `Thiếu ${s.run.missing_hours} giờ, đủ sau khoảng ${s.run.eta_hours} giờ` : (s.run?.reason ?? "—")}
                  </TableCell>
                  <TableCell className="tw:text-right">
                    <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => run.mutate(s.node_id)} aria-label={`Chạy ngay ${s.station_code}`}>
                      <Play aria-hidden="true" /> Chạy ngay
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function Accuracy() {
  const q = useAdminQuery<{ items: AccuracyRow[]; from_day: string; to_day: string }>("forecast", "/admin/forecast/accuracy?group_by=horizon");
  const max = Math.max(1, ...(q.data?.items ?? []).flatMap((r) => [r.mae, r.persistence_mae ?? 0]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Độ chính xác theo mốc (7 ngày)</CardTitle>
        <CardDescription>MAE của model so với baseline persistence (giữ nguyên AQI hiện tại); skill &gt; 0 nghĩa là model tốt hơn. Không tính trạm mô phỏng.</CardDescription>
      </CardHeader>
      <CardContent className={FLUSH_TABLE}>
        {q.isPending && <LoadingRows rows={3} />}
        {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyPanel title="Chưa có cặp dự báo – thực tế">Độ chính xác có sau khi các giờ đích của dự báo đã đóng.</EmptyPanel>}
        {q.data && q.data.items.length > 0 && (
          <Table>
            <TableHeader><TableRow><TableHead>Mốc</TableHead><TableHead className="tw:w-1/2">MAE model / persistence</TableHead><TableHead className="tw:text-right">RMSE</TableHead><TableHead className="tw:text-right">Bias</TableHead><TableHead className="tw:text-right">Skill</TableHead><TableHead className="tw:text-right">Số cặp</TableHead></TableRow></TableHeader>
            <TableBody>
              {q.data.items.map((r) => (
                <TableRow key={r.horizon}>
                  <TableCell>+{r.horizon} giờ</TableCell>
                  <TableCell>
                    <div className="tw:grid tw:gap-1 tw:text-xs">
                      <span className="tw:flex tw:items-center tw:gap-2"><span className="tw:h-2 tw:rounded tw:bg-primary" style={{ width: `${(r.mae / max) * 100}%` }} aria-hidden="true" />model {formatNumber(r.mae, 1)}</span>
                      <span className="tw:flex tw:items-center tw:gap-2"><span className="tw:h-2 tw:rounded tw:bg-muted-foreground/50" style={{ width: `${((r.persistence_mae ?? 0) / max) * 100}%` }} aria-hidden="true" />persistence {formatNumber(r.persistence_mae, 1)}</span>
                    </div>
                  </TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.rmse, 1)}</TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.bias, 1)}</TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{r.skill == null ? "—" : formatNumber(r.skill, 2)}</TableCell>
                  <TableCell className="tw:text-right tw:tabular-nums">{r.n}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function Compare() {
  const stations = useAdminQuery<{ items: NodeRunStatus[] }>("forecast", "/admin/forecast/runs?latest=true");
  const [node, setNode] = useState("");
  const [horizon, setHorizon] = useState("3");
  const nodeId = node || String(stations.data?.items[0]?.node_id ?? "");
  const q = useAdminQuery<{ items: ComparePoint[] }>("forecast", `/admin/forecast/compare${qs({ node_id: nodeId, horizon })}`, { enabled: Boolean(nodeId) });
  const pts = q.data?.items ?? [];
  const series = [
    { name: "Thực tế (AQI giờ)", unit: "", color: "#0f172a", axis: 0 as const, digits: 0, points: pts.map((p): [number, number | null] => [Date.parse(p.target_hour), p.actual_aqi]) },
    { name: `Dự báo +${horizon} giờ`, unit: "", color: "#15803d", axis: 0 as const, digits: 0, dashed: true, points: pts.map((p): [number, number | null] => [Date.parse(p.target_hour), p.predicted_aqi]) },
    { name: "Persistence", unit: "", color: "#94a3b8", axis: 0 as const, digits: 0, points: pts.map((p): [number, number | null] => [Date.parse(p.target_hour), p.persistence_aqi]) },
  ];
  return (
    <Card>
      <CardHeader><CardTitle>Dự báo so với thực tế</CardTitle><CardDescription>Theo giờ đích, 7 ngày gần nhất, các lần dự báo được công khai.</CardDescription></CardHeader>
      <CardContent className="tw:grid tw:gap-3">
        <div className="tw:flex tw:flex-wrap tw:items-end tw:gap-3">
          <NativeSelect label="Trạm" value={nodeId} onChange={setNode}
                        options={(stations.data?.items ?? []).map((s) => ({ value: String(s.node_id), label: `${s.station_code} · ${s.name}` }))} />
          <NativeSelect label="Mốc" value={horizon} onChange={setHorizon} options={HORIZONS.map((h) => ({ value: String(h), label: `+${h} giờ` }))} />
        </div>
        {q.isError && <ErrorPanel message={q.error.message} />}
        {nodeId && q.data && <SeriesChart title="Dự báo so với thực tế" series={series} emptyText="Chưa có dự báo nào có giờ đích trong khoảng này" />}
      </CardContent>
    </Card>
  );
}

function PredictCsv() {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [t, setT] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const predict = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append("file", file!);
      if (t) form.append("t", t);
      return adminRequest<{ dir_name: string; input_time: string; items: { horizon_h: number; target_time: string; predicted_aqi: number }[] }>(
        "/admin/forecast/predict-csv", { method: "POST", form });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!file) return setLocalError("Chọn file CSV.");
    if (file.size > CSV_MAX_BYTES) return setLocalError("File quá lớn (tối đa 5 MB).");
    predict.mutate();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Dự báo từ CSV</CardTitle>
        <CardDescription>CSV đúng schema dataset.csv (time, AQI, pm10, pm2_5, Humidity, Temperature), tối đa 5 MB / 20 000 dòng. Không lưu kết quả.</CardDescription>
      </CardHeader>
      <CardContent className="tw:grid tw:gap-3">
        <form className="tw:grid tw:gap-3 tw:sm:grid-cols-[1fr_14rem_auto] tw:sm:items-end" onSubmit={submit} noValidate>
          <div className="tw:grid tw:gap-1.5"><Label htmlFor={`${id}-file`}>File CSV</Label>
            <Input id={`${id}-file`} type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
          <div className="tw:grid tw:gap-1.5"><Label htmlFor={`${id}-t`}>Giờ đầu vào (tùy chọn)</Label>
            <Input id={`${id}-t`} type="datetime-local" step={3600} value={t} onChange={(e) => setT(e.target.value)} /></div>
          <Button type="submit" disabled={predict.isPending}><Upload aria-hidden="true" /> Dự báo</Button>
        </form>
        {(localError || predict.isError) && <p role="alert" className="tw:text-sm tw:text-destructive">{localError ?? errorText(predict.error)}</p>}
        {predict.data && (
          <div>
            <p className="tw:mb-2 tw:text-sm tw:text-muted-foreground">Model {predict.data.dir_name} · giờ đầu vào {predict.data.input_time.replace("T", " ")}</p>
            <Table>
              <TableHeader><TableRow><TableHead>Mốc</TableHead><TableHead>Giờ đích</TableHead><TableHead className="tw:text-right">AQI dự báo</TableHead></TableRow></TableHeader>
              <TableBody>
                {predict.data.items.map((r) => (
                  <TableRow key={r.horizon_h}><TableCell>+{r.horizon_h} giờ</TableCell><TableCell>{r.target_time.replace("T", " ")}</TableCell><TableCell className="tw:text-right tw:tabular-nums">{formatNumber(r.predicted_aqi, 1)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
