import { describe, expect, it } from "vitest";
import { beaufort, compass, windStrength } from "./weather";

describe("hiển thị gió", () => {
  it("cấp Beaufort theo ngưỡng m/s (ranh giới thuộc cấp trên)", () => {
    expect([0, 0.49, 0.5, 1.6, 3.3, 3.4, 5.5, 10.8, 17.2, 32.6, 32.7, 60].map(beaufort)).toEqual([
      0, 0, 1, 2, 2, 3, 4, 6, 8, 11, 12, 12,
    ]); // fmt: skip
  });

  it("nhóm sức gió theo cấp", () => {
    expect([0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(windStrength)).toEqual([
      "calm", "light", "light", "moderate", "moderate", "strong", "strong", "gale", "gale", "storm", "storm",
    ]); // fmt: skip
  });

  it("hướng gió 8 phương; 337,5° trở lên quay về Bắc, góc âm hoặc ≥ 360 vẫn đúng", () => {
    expect([0, 22, 23, 90, 135, 180, 225, 270, 315, 337, 338, 359, 360, -45, 405].map(compass)).toEqual([
      "n", "n", "ne", "e", "se", "s", "sw", "w", "nw", "nw", "n", "n", "n", "nw", "ne",
    ]); // fmt: skip
  });
});
