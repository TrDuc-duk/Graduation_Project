import { Effect } from "@animate-ui/react/primitives/effects/effect";
import type { ReactNode } from "react";

export const REVEAL_STEP_MS = 80; // khoảng cách giữa các khối hiện lần lượt (recipe page: 80–100ms)

/**
 * Một khối của trang hiện dần khi trang mở (Effect của Animate UI: mờ → rõ, nhòe 4px → nét, trồi 16px trên
 * `spring.entrance`), khối thứ `order` trễ `order × 80ms`. Chỉ chạy một lần khi gắn vào DOM: số liệu mới (SSE, làm
 * mới) không làm khối hiện lại. Giảm chuyển động: chỉ còn mờ dần, không trồi.
 */
export function Reveal({ children, order = 0, className }: { children: ReactNode; order?: number; className?: string }) {
  return (
    <Effect fade blur={{ initialBlur: 4 }} slide={{ offset: 16 }} delay={order * REVEAL_STEP_MS} className={className}>
      {children}
    </Effect>
  );
}
