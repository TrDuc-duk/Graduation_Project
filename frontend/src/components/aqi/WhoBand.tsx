import { Info } from "lucide-react";

/** Thông tin tham khảo WHO 2021; không so số đo tức thời với ngưỡng trung bình năm/24 giờ. */
export function WhoBand({ pm25 }: { pm25: number | null | undefined }) {
  if (pm25 == null) return null;
  return (
    <p className="who-band">
      <Info size={20} aria-hidden="true" className="who-band__icon" />
      <span>
        Tham khảo <a href="https://www.who.int/publications/i/item/9789240034228/" target="_blank" rel="noreferrer">WHO 2021</a>:
        {" "}<strong>PM2.5 trung bình năm 5 µg/m³, trung bình 24 giờ 15 µg/m³.</strong>
        {" "}Các ngưỡng này không áp dụng trực tiếp cho một số đo tức thời.
      </span>
    </p>
  );
}
