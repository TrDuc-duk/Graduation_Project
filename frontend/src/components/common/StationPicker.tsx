import { useTranslation } from "react-i18next";
import type { StationOut } from "@/api/publicTypes";

/** Chọn trạm công khai theo mã (URL `?station=`); trạm mô phỏng có nhãn "Mô phỏng". */
export function StationPicker({
  stations,
  value,
  onChange,
  label,
}: {
  stations: StationOut[];
  value: string | null;
  onChange: (code: string) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  return (
    <label className="field field--inline">
      <span>{label ?? t("common.station")}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {!value && (
          <option value="" disabled>
            {t("common.chooseStation")}
          </option>
        )}
        {stations.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.id}
            {s.is_simulated ? ` · ${t("common.simulated")}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
