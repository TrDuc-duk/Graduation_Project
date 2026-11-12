import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";

/** Thông tin tham khảo WHO 2021; không so số đo tức thời với ngưỡng trung bình năm/24 giờ. */
export function WhoBand({ pm25 }: { pm25: number | null | undefined }) {
  const { t } = useTranslation();
  if (pm25 == null) return null;
  return (
    <p className="who-band">
      <Info size={20} aria-hidden="true" className="who-band__icon" />
      <span>
        {t("aqi.whoRef")} <a href="https://www.who.int/publications/i/item/9789240034228/" target="_blank" rel="noreferrer">WHO 2021</a>:
        {" "}<strong>{t("aqi.whoValues")}</strong>
        {" "}{t("aqi.whoNote")}
      </span>
    </p>
  );
}
