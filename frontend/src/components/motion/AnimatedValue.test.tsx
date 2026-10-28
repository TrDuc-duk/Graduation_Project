import { ReducedMotionConfig } from "@animate-ui/react/utils/motion";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { reducedMotion } from "@/test/setup";
import { AnimatedValue } from "./AnimatedValue";

const ui = (value: number) => (
  <ReducedMotionConfig>
    <AnimatedValue value={value} />
  </ReducedMotionConfig>
);

describe("AnimatedValue", () => {
  it("không animate khi mới hiển thị; đổi giá trị thì thay tại chỗ, khung bao giữ nguyên", async () => {
    const { container, rerender } = render(ui(52));
    const box = container.querySelector(".swap");
    expect(container.querySelectorAll(".swap__value")).toHaveLength(1);
    expect(box).toHaveTextContent("52");
    rerender(ui(60));
    expect(container.querySelector(".swap")).toBe(box); // không remount phần bao
    await waitFor(() => expect(container.querySelectorAll(".swap__value")).toHaveLength(1));
    expect(box).toHaveTextContent("60");
  });

  it("giảm chuyển động: đổi ngay, không có lớp chuyển tiếp", async () => {
    reducedMotion.value = true;
    const { container, rerender } = render(ui(52));
    rerender(ui(181));
    await waitFor(() => expect(container.querySelector(".swap")).toHaveTextContent(/^181$/));
    const value = container.querySelector<HTMLElement>(".swap__value")!;
    expect(value.style.opacity === "" || value.style.opacity === "1").toBe(true);
  });
});
