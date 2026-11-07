import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { adminDownload } from "@/admin/api/client";
import { qs, useAdminQuery } from "@/admin/api/hooks";
import type { AdminNode, Completeness, CompletenessRow, Page } from "@/admin/api/types";
import { NativeSelect } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Button } from "@/admin/components/ui/button";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { formatDateTime, formatNumber } from "@/lib/format";

const HOUR_MS = 3_600_000;
const VN_HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Ho_Chi_Minh" });
const RANGES = [1, 3, 7, 14, 31].map((d) => ({ value: String(d), label: `${d} ngày` }));

/** Thang độ phủ: một sắc xanh nhạt → đậm (đã kiểm bằng validator: đơn sắc, đơn điệu, bậc nhạt nhất ≥ 2:1 với nền). */
export const COVERAGE_BINS = [
  { min: 0, label: "Dưới 25 %", color: "#86b6ef" },
  { min: 0.25, label: "25–50 %", color: "#3987e5" },
  { min: 0.5, label: "50–75 %", color: "#256abf" },
  { min: 0.75, label: "75–95 %", color: "#184f95" },
  { min: 0.95, label: "Từ 95 %", color: "#0d366b" },
];
// Giờ không có dòng node_hourly: vân chéo trên nền xám (khác "0 %" chứ không chỉ nhạt hơn)
const MISSING_BG = "repeating-linear-gradient(135deg, var(--color-muted, #ececea) 0 2px, transparent 2px 4px)";
// Có số liệu giờ nhưng không đo độ phủ (giờ nạp từ CSV của trạm mô phỏng): xám trung tính, không thuộc thang xanh
const NO_COVERAGE = "#a8a8a3";

export function coverageBin(c: number) {
  return [...COVERAGE_BINS].reverse().find((b) => c >= b.min) ?? COVERAGE_BINS[0];
}

/** Mô tả một ô bằng chữ (nhãn trợ năng + dòng thông tin khi rê chuột/focus). */
export function cellText(row: CompletenessRow, hour: string, i: number): string {
  const label = `${row.station_code}, giờ kết thúc ${formatDateTime(hour)}`;
  if (row.samples[i] == null) return `${label}: không có dữ liệu`;
  const cov = row.coverage[i];
  if (cov == null) return `${label}: có số liệu giờ, không đo độ phủ (nạp từ CSV)`;
  const excluded = row.excluded[i] ? `, ${row.excluded[i]} bản ghi bị loại` : "";
  return `${label}: ${row.samples[i]} mẫu, độ phủ ${formatNumber(cov * 100, 0)} %${excluded}`;
}

/** Dữ liệu (A7): heatmap độ phủ node × giờ (bấm ô → dữ liệu thô của giờ đó) và xuất CSV. */
export function DataPage() {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <>
      <AdminPageHeader title="Dữ liệu" description="Độ phủ dữ liệu theo giờ của từng node và xuất CSV (theo giờ đúng định dạng dataset.csv để train, hoặc dữ liệu thô kèm cờ chất lượng)." />
      <Notice message={notice} />
      <div className="tw:grid tw:grid-cols-[minmax(0,1fr)] tw:gap-4">
        <Heatmap />
        <ExportForm onDone={setNotice} />
      </div>
    </>
  );
}

function Heatmap() {
  const [days, setDays] = useState("7");
  const [info, setInfo] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const from = new Date(now - Number(days) * 24 * HOUR_MS).toISOString();
  const q = useAdminQuery<Completeness>("data", `/admin/data/completeness${qs({ from, to: new Date(now).toISOString() })}`, { refetchMs: 300_000 });
  const data = q.data;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; // mở ở các giờ mới nhất
  }, [data]);
  return (
    <DataPanel
      title="Độ phủ dữ liệu theo giờ"
      description="Mỗi ô là một giờ (nhãn theo giờ kết thúc); màu càng đậm càng đủ mẫu. Bấm một ô để xem dữ liệu thô của giờ đó."
      toolbar={<NativeSelect label="Khoảng thời gian" value={days} onChange={setDays} options={RANGES} />}
    >
      {q.isPending && <LoadingRows rows={3} />}
      {q.isError && <ErrorPanel message={q.error.message} onRetry={() => void q.refetch()} />}
      {data && data.nodes.length === 0 && <EmptyPanel title="Chưa có node nào" />}
      {data && data.nodes.length > 0 && (
        <div className="tw:grid tw:grid-cols-[minmax(0,1fr)] tw:gap-3">
          <Legend />
          <p className="tw:min-h-5 tw:text-sm tw:text-muted-foreground" data-testid="heatmap-info">{info ?? "Rê chuột hoặc dùng phím Tab trên một ô để xem chi tiết."}</p>
          <div ref={scroller} className="tw:relative tw:overflow-x-auto tw:pb-1">
            <table className="tw:border-separate tw:border-spacing-0" aria-label="Heatmap độ phủ dữ liệu">
              <thead>
                <tr>
                  <th scope="col" className="tw:sticky tw:left-0 tw:z-10 tw:bg-card tw:pr-3 tw:text-left tw:text-xs tw:font-medium tw:text-muted-foreground">Node</th>
                  {data.hours.map((h, i) => {
                    const d = new Date(h);
                    const dayStart = i === 0 || VN_HOUR.format(d) === "01"; // hour_end 01:00 = giờ đầu của ngày (giờ Việt Nam)
                    return (
                      <th key={h} scope="col" className="tw:h-5 tw:p-0 tw:text-left tw:align-bottom tw:text-[10px] tw:font-normal tw:whitespace-nowrap tw:text-muted-foreground">
                        {dayStart ? <span className="tw:inline-block tw:w-0 tw:overflow-visible">{d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })}</span> : <span className="tw:sr-only">{formatDateTime(h)}</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.nodes.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="tw:sticky tw:left-0 tw:z-10 tw:bg-card tw:py-px tw:pr-3 tw:text-left tw:text-xs tw:font-medium tw:whitespace-nowrap">
                      <Link to={`/admin/nodes/${row.id}`} className="tw:text-primary tw:hover:underline">{row.station_code}</Link>
                      {row.is_simulated && <span className="tw:ml-1 tw:text-muted-foreground">(mô phỏng)</span>}
                    </th>
                    {data.hours.map((h, i) => {
                      const text = cellText(row, h, i);
                      const cov = row.coverage[i];
                      const style = row.samples[i] == null ? { backgroundImage: MISSING_BG } : { backgroundColor: cov == null ? NO_COVERAGE : coverageBin(cov).color };
                      const end = new Date(h).getTime();
                      const to = `/admin/nodes/${row.id}${qs({ from: new Date(end - HOUR_MS).toISOString(), to: new Date(end).toISOString() })}`;
                      return (
                        <td key={h} className="tw:p-px">
                          <Link to={to} aria-label={text} title={text} style={style} onMouseEnter={() => setInfo(text)} onFocus={() => setInfo(text)}
                                className="tw:block tw:h-4 tw:w-2 tw:rounded-[2px] tw:outline-none tw:hover:ring-2 tw:hover:ring-foreground/60 tw:focus-visible:ring-2 tw:focus-visible:ring-ring" />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Summary data={data} />
        </div>
      )}
    </DataPanel>
  );
}

/** Chú giải thang màu, luôn kèm chữ. */
function Legend() {
  return (
    <ul className="tw:flex tw:flex-wrap tw:items-center tw:gap-x-4 tw:gap-y-1 tw:text-xs tw:text-muted-foreground" aria-label="Chú giải độ phủ">
      {COVERAGE_BINS.map((b) => (
        <li key={b.min} className="tw:flex tw:items-center tw:gap-1.5">
          <span className="tw:inline-block tw:h-3 tw:w-4 tw:rounded-[2px]" style={{ backgroundColor: b.color }} aria-hidden="true" /> {b.label}
        </li>
      ))}
      <li className="tw:flex tw:items-center tw:gap-1.5">
        <span className="tw:inline-block tw:h-3 tw:w-4 tw:rounded-[2px]" style={{ backgroundColor: NO_COVERAGE }} aria-hidden="true" /> Không đo độ phủ (nạp CSV)
      </li>
      <li className="tw:flex tw:items-center tw:gap-1.5">
        <span className="tw:inline-block tw:h-3 tw:w-4 tw:rounded-[2px] tw:border" style={{ backgroundImage: MISSING_BG }} aria-hidden="true" /> Không có dữ liệu
      </li>
    </ul>
  );
}

/** Bảng tóm tắt theo node (bản dạng bảng của heatmap): giờ có dữ liệu, độ phủ trung bình, bản ghi bị loại. */
function Summary({ data }: { data: Completeness }) {
  const total = data.hours.length;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Node</TableHead>
          <TableHead className="tw:text-right">Giờ có dữ liệu</TableHead>
          <TableHead className="tw:text-right">Giờ thiếu</TableHead>
          <TableHead className="tw:text-right">Độ phủ trung bình</TableHead>
          <TableHead className="tw:text-right">Bản ghi bị loại</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.nodes.map((row) => {
          const withData = row.samples.filter((s) => s != null).length;
          const measured = row.coverage.some((c) => c != null); // giờ thiếu tính 0; node chỉ có giờ nạp CSV → "—"
          const avg = total && measured ? row.coverage.reduce<number>((sum, c) => sum + (c ?? 0), 0) / total : null;
          const excluded = row.excluded.reduce((sum, n) => sum + n, 0);
          return (
            <TableRow key={row.id}>
              <TableCell><span className="tw:font-medium">{row.station_code}</span> · {row.name}</TableCell>
              <TableCell className="tw:text-right tw:tabular-nums">{withData}/{total}</TableCell>
              <TableCell className="tw:text-right tw:tabular-nums">{total - withData}</TableCell>
              <TableCell className="tw:text-right tw:tabular-nums">{avg == null ? "—" : `${formatNumber(avg * 100, 0)} %`}</TableCell>
              <TableCell className="tw:text-right tw:tabular-nums">{excluded}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

const today = () => new Date(Date.now() + 7 * HOUR_MS).toISOString().slice(0, 10); // ngày hiện tại theo giờ Việt Nam
const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 24 * HOUR_MS).toISOString().slice(0, 10);

/** Xuất CSV một node: chọn khoảng ngày (giờ Việt Nam, đủ cả ngày cuối), thô (≤ 31 ngày) hoặc theo giờ (≤ 2 năm). */
function ExportForm({ onDone }: { onDone: (msg: string) => void }) {
  const nodes = useAdminQuery<Page<AdminNode>>("nodes", "/admin/nodes?page_size=200");
  const [nodeId, setNodeId] = useState("");
  const [resolution, setResolution] = useState("hour");
  const [fromDay, setFromDay] = useState(() => shiftDay(today(), -6));
  const [toDay, setToDay] = useState(today);
  const options = (nodes.data?.items ?? []).map((n) => ({ value: String(n.id), label: `${n.station_code} · ${n.name}` }));
  const selected = nodeId || options[0]?.value || "";
  const valid = Boolean(selected) && fromDay <= toDay;
  const download = useMutation({
    mutationFn: () =>
      adminDownload(
        `/admin/data/export.csv${qs({ node_id: selected, resolution, from: `${fromDay}T00:00:00+07:00`, to: `${shiftDay(toDay, 1)}T00:00:00+07:00` })}`,
        `export_${resolution}.csv`,
      ),
    onSuccess: (name) => onDone(`Đã tải ${name}.`),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) download.mutate();
  };
  return (
    <DataPanel title="Xuất CSV" description="Theo giờ: cột time, AQI, pm10, pm2_5, Humidity, Temperature (giờ Việt Nam), nạp lại được vào code ML. Thô: mọi bản ghi kèm cờ chất lượng.">
      <form className="tw:grid tw:gap-4 tw:sm:grid-cols-2 tw:lg:grid-cols-[2fr_1fr_1fr_1fr_auto] tw:lg:items-end" onSubmit={submit} noValidate>
        <NativeSelect label="Node" value={selected} onChange={setNodeId} options={options.length ? options : [{ value: "", label: "Chưa có node" }]} />
        <NativeSelect label="Độ phân giải" value={resolution} onChange={setResolution} options={[{ value: "hour", label: "Theo giờ (≤ 2 năm)" }, { value: "raw", label: "Dữ liệu thô (≤ 31 ngày)" }]} />
        <div className="tw:grid tw:gap-1.5">
          <Label htmlFor="export-from">Từ ngày</Label>
          <Input id="export-from" type="date" value={fromDay} max={toDay} onChange={(e) => setFromDay(e.target.value)} />
        </div>
        <div className="tw:grid tw:gap-1.5">
          <Label htmlFor="export-to">Đến hết ngày</Label>
          <Input id="export-to" type="date" value={toDay} min={fromDay} onChange={(e) => setToDay(e.target.value)} aria-invalid={fromDay > toDay} />
        </div>
        <Button type="submit" disabled={!valid || download.isPending}><Download aria-hidden="true" /> Tải CSV</Button>
      </form>
      {download.isError && <div className="tw:mt-3"><ErrorPanel message={(download.error as Error).message} /></div>}
    </DataPanel>
  );
}
