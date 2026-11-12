import { BarChart } from "echarts/charts";
import { AriaComponent, GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import i18n from "@/i18n";
import type { AqiLevel, ProfileOut } from "@/api/publicTypes";
import { levelByValue } from "@/lib/aqi";
import { formatNumber } from "@/lib/format";

echarts.use([BarChart, GridComponent, TooltipComponent, AriaComponent, CanvasRenderer]);

const AXIS_TEXT = "#475569";
const GRID_LINE = "#EDF1F6";
const NO_LEVEL = "#94A3B8";
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Nhãn giờ "07:00" (giờ trong ngày theo giờ Việt Nam, là giờ kết thúc của trung bình giờ). */
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Giờ có AQI trung bình cao nhất và thấp nhất (bỏ giờ không có dữ liệu); null nếu chưa có giờ nào. */
export function peakHours(items: ProfileOut["items"]) {
  const valued = items.filter((i) => i.aqi !== null) as { hour_of_day: number; aqi: number; n_hours: number }[];
  if (!valued.length) return null;
  const max = valued.reduce((a, b) => (b.aqi > a.aqi ? b : a));
  const min = valued.reduce((a, b) => (b.aqi < a.aqi ? b : a));
  return { max, min };
}

/**
 * Chu kỳ ngày của một trạm: cột AQI giờ trung bình cho từng giờ trong ngày, màu cột theo mức AQI (mức ghi bằng
 * chữ trong tooltip và bảng). Một chuỗi nên không có chú giải; giờ không có dữ liệu để trống. Có bảng thay thế.
 */
export function ProfileChart({ data, levels, title }: { data: ProfileOut; levels: AqiLevel[] | undefined; title: string }) {
  const { t, i18n: { language } } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const peak = peakHours(data.items);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(buildOption(title, data, levels), { notMerge: true });
  }, [title, data, levels, language]);
  const peakVars = peak && { maxHour: hourLabel(peak.max.hour_of_day), maxAqi: peak.max.aqi, minHour: hourLabel(peak.min.hour_of_day), minAqi: peak.min.aqi };

  return (
    <div className="chart">
      <div ref={ref} className="chart__canvas" role="img"
           aria-label={`${title}. ${peakVars ? t("profile.peakText", peakVars) : t("profile.noData")}`} />
      {!peak && <p className="chart__empty">{t("profile.empty", { days: data.days })}</p>}
      {peakVars && (
        <p className="chart__note profile__peak">
          <Trans i18nKey="profile.peak" values={peakVars} components={{ 1: <strong />, 3: <strong /> }} />
        </p>
      )}
      <details className="profile__table">
        <summary>{t("profile.table")}</summary>
        <table>
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr><th scope="col">{t("profile.colHour")}</th><th scope="col">{t("profile.colAqi")}</th><th scope="col">{t("profile.colLevel")}</th><th scope="col">{t("profile.colHours")}</th></tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.hour_of_day}>
                <th scope="row">{hourLabel(i.hour_of_day)}</th>
                <td>{formatNumber(i.aqi, 0)}</td>
                <td>{levelByValue(levels, i.aqi)?.label ?? "—"}</td>
                <td>{i.n_hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

interface BarParam {
  dataIndex: number;
  value: number | null;
}

function buildOption(title: string, data: ProfileOut, levels: AqiLevel[] | undefined): echarts.EChartsCoreOption {
  return {
    animation: !reducedMotion,
    animationDuration: 400,
    textStyle: { fontFamily: '"Be Vietnam Pro", sans-serif' },
    aria: { enabled: true, label: { description: title } },
    grid: { left: 4, right: 8, top: 36, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "item",
      confine: true,
      backgroundColor: "rgba(255, 255, 255, 0.98)",
      borderColor: "#E2E8F0",
      borderWidth: 1,
      padding: [10, 12],
      extraCssText: "border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.12);",
      textStyle: { color: "#0F172A", fontSize: 12 },
      formatter: (p: unknown) => {
        const { dataIndex } = p as BarParam;
        const item = data.items[dataIndex];
        const level = levelByValue(levels, item.aqi);
        return `<div class="chart-tooltip__time">${i18n.t("profile.tooltipHead", { hour: hourLabel(item.hour_of_day), days: data.days })}</div>`
          + `<div class="chart-tooltip__row"><span>AQI</span><strong>${formatNumber(item.aqi, 0)}</strong></div>`
          + (level ? `<div class="chart-tooltip__row"><span>${i18n.t("profile.tooltipLevel")}</span><strong>${level.label}</strong></div>` : "")
          + `<div class="chart-tooltip__time">${i18n.t("profile.tooltipHours", { count: item.n_hours })}</div>`;
      },
    },
    xAxis: {
      type: "category",
      data: data.items.map((i) => hourLabel(i.hour_of_day)),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: GRID_LINE } },
      axisLabel: { color: AXIS_TEXT, fontSize: 11, interval: 2, formatter: (v: string) => v.slice(0, 2) + "h" },
    },
    yAxis: {
      type: "value",
      name: "AQI",
      nameGap: 14,
      nameTextStyle: { color: AXIS_TEXT, fontWeight: 600, align: "left" },
      splitNumber: 4,
      axisLabel: { color: AXIS_TEXT, fontSize: 11 },
      splitLine: { lineStyle: { color: GRID_LINE } },
    },
    series: [
      {
        name: i18n.t("profile.series"),
        type: "bar",
        barCategoryGap: "18%", // khe giữa các cột
        data: data.items.map((i) => ({
          value: i.aqi,
          itemStyle: { color: levelByValue(levels, i.aqi)?.color ?? NO_LEVEL, borderRadius: [4, 4, 0, 0] },
        })),
        emphasis: { itemStyle: { borderColor: "#0F172A", borderWidth: 1 } },
      },
    ],
  };
}
