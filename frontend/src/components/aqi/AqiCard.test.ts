import { describe, expect, it } from "vitest";
import { SCALE } from "@/test/fixtures";
import { barPercent } from "./AqiCard";

describe("vị trí trên thanh thang AQI", () => {
  it("6 đoạn đều nhau, nội suy trong mức; vượt mức cao nhất thì nằm ở đoạn cuối", () => {
    const at = (v: number) => Math.round(barPercent(SCALE.items, v) * 10) / 10;
    expect(at(0)).toBe(0);
    expect(at(50)).toBe(16.7); // hết mức Tốt
    expect(at(150)).toBe(50); // hết mức thứ 3
    expect(at(500)).toBe(100);
    expect(at(650)).toBe(100);
    expect(at(75)).toBeGreaterThan(at(51));
  });
});
