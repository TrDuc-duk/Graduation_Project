import type { StationOut } from "@/api/publicTypes";

/** Chọn trạm công khai theo mã (URL `?station=`); trạm mô phỏng có nhãn "Mô phỏng". */
export function StationPicker({
  stations,
  value,
  onChange,
  label = "Trạm",
}: {
  stations: StationOut[];
  value: string | null;
  onChange: (code: string) => void;
  label?: string;
}) {
  return (
    <label className="field field--inline">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {!value && (
          <option value="" disabled>
            Chọn trạm…
          </option>
        )}
        {stations.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.id}
            {s.is_simulated ? " · Mô phỏng" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
