import { AlertTriangle, CircleAlert, CircleCheck, Info, WifiOff } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

type Tone = "ok" | "info" | "warning" | "danger" | "offline";

const ICONS = { ok: CircleCheck, info: Info, warning: AlertTriangle, danger: CircleAlert, offline: WifiOff };

/** Dải thông báo trạng thái (mất kết nối, dữ liệu cũ, cách ly...). Có icon + chữ, không chỉ dựa vào màu. */
export function StatusBanner({ tone, title, children, style }: { tone: Tone; title: string; children?: ReactNode; style?: CSSProperties }) {
  const Icon = ICONS[tone];
  return (
    <div className={`banner banner--${tone}`} style={style} role={tone === "danger" || tone === "offline" ? "alert" : "status"}>
      <Icon className="banner__icon" aria-hidden="true" size={20} style={style?.color ? { color: style.color } : undefined} />
      <div>
        <p className="banner__title">{title}</p>
        {children && <p className="banner__text">{children}</p>}
      </div>
    </div>
  );
}
