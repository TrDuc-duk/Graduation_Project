import { useTranslation } from "react-i18next";
import type { LucideIcon } from "lucide-react";
import { EMPTY, formatNumber } from "@/lib/format";

interface Props {
  label: string;
  value: number | null | undefined;
  unit: string;
  digits?: number;
  icon: LucideIcon;
  hint?: string; // ghi chú nhỏ dưới giá trị (vd. nguồn dữ liệu, lý do thiếu)
  minor?: boolean; // thẻ phụ, nhỏ hơn (eCO₂, TVOC)
}

/** Ô một thông số: tên, giá trị kèm đơn vị. Giá trị null hiển thị "—" và không kèm đơn vị. */
export function MetricCard({ label, value, unit, digits = 1, icon: Icon, hint, minor }: Props) {
  const { t } = useTranslation();
  const text = formatNumber(value, digits);
  const missing = text === EMPTY;
  return (
    <article className={`metric ${missing ? "metric--missing" : ""} ${minor ? "metric--minor" : ""}`}>
      <header className="metric__head">
        <Icon size={18} aria-hidden="true" className="metric__icon" />
        <h3 className="metric__label">{label}</h3>
      </header>
      <p className="metric__value" aria-label={missing ? t("metrics.noData", { label }) : `${label}: ${text} ${unit}`}>
        <span>{text}</span>
        {!missing && <span className="metric__unit">{unit}</span>}
      </p>
      <p className="metric__hint">{hint ?? (missing ? t("metrics.invalid") : "\u00a0")}</p>
    </article>
  );
}
