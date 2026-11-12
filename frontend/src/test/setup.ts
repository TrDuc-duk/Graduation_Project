// Thiết lập chung cho Vitest: matcher của jest-dom, dọn DOM sau mỗi test, API trình duyệt jsdom không có.
import "@testing-library/jest-dom/vitest";
import "@/i18n"; // giao diện công khai mặc định tiếng Việt trong test
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/** `prefers-reduced-motion` trong test; đặt `reducedMotion.value = true` để thử nhánh giảm chuyển động. */
export const reducedMotion = { value: false };

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion.value : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// IntersectionObserver giả (jsdom không có): Effect của Animate UI luôn đăng ký quan sát vùng nhìn thấy
if (typeof (window as { IntersectionObserver?: unknown }).IntersectionObserver === "undefined") {
  class NoopObserver {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds = [];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  window.IntersectionObserver = NoopObserver as unknown as typeof IntersectionObserver;
}

// ResizeObserver giả (jsdom không có): Radix (vị trí popup) và ECharts dùng để đo khung
if (typeof (window as { ResizeObserver?: unknown }).ResizeObserver === "undefined") {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

afterEach(() => {
  cleanup();
  reducedMotion.value = false;
});
