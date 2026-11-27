import { describe, expect, it } from "vitest";
import { beaufort, compass, conditionKey, kmh, uvPercent, windStrength } from "./weather";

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

  it("đổi m/s sang km/h", () => {
    expect([0, 2.1, 9.4, 32.7].map(kmh)).toEqual([0, 8, 34, 118]);
  });
});

describe("hiển thị trạng thái trời và UV", () => {
  it("trời quang/ít mây ban đêm dùng tên riêng; trạng thái khác giữ nguyên", () => {
    expect(conditionKey("clear", true)).toBe("weather.condition.clear");
    expect(conditionKey("clear", false)).toBe("weather.condition.clear_night");
    expect(conditionKey("mainly_clear", false)).toBe("weather.condition.mainly_clear_night");
    expect(conditionKey("rain", false)).toBe("weather.condition.rain");
  });

  it("vị trí trên thanh UV: 0 → đầu, 11 trở lên → cuối, số âm → đầu", () => {
    expect([0, 5.5, 11, 14, -1].map(uvPercent)).toEqual([0, 50, 100, 100, 0]);
  });
});
