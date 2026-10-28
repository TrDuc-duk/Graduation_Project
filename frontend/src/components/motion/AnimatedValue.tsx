import { blur, transition, useShouldReduceMotion, useTempoTransition } from "@animate-ui/react/utils/motion";
import { AnimatePresence, motion } from "motion/react";

/**
 * Một giá trị đổi tại chỗ (số AQI, nhãn mức) khi có số liệu mới: giá trị cũ mờ đi, giá trị mới hiện lên qua một lớp
 * nhòe nhẹ (recipe swap của Animate UI, `transition.swap` + `blur.icon`), không chạy số, không co giãn chữ.
 * Không chạy khi mới hiển thị; giảm chuyển động (reduced motion) thì đổi ngay. Phần tử bao ngoài giữ nguyên nên
 * cập nhật SSE không remount gì khác.
 */
export function AnimatedValue({ value }: { value: string | number }) {
  const reduce = useShouldReduceMotion();
  const swap = useTempoTransition(transition.swap);
  const t = reduce ? transition.instant : swap;
  return (
    <span className="swap">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={String(value)}
          className="swap__value"
          initial={{ opacity: 0, filter: blur.icon }}
          animate={{ opacity: 1, filter: "blur(0px)", transition: t }}
          exit={{ opacity: 0, filter: blur.icon, transition: t }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
