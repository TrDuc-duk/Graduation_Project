import { describe, expect, it } from "vitest";
import { SCALE, station } from "@/test/fixtures";
import { getStationAqi, isOffline, levelByKey, levelByValue } from "./aqi";

describe("thang AQI từ backend", () => {
  it("tra theo mã và theo giá trị, ranh giới 50/51…300/301; quá 500 → mức cao nhất", () => {
    expect(levelByKey(SCALE.items, "usg")?.label).toBe("Không tốt cho nhóm nhạy cảm");
    expect([0, 50, 51, 100, 101, 300, 301, 650].map((v) => levelByValue(SCALE.items, v)?.level)).toEqual([
      "good", "good", "moderate", "moderate", "usg", "very_unhealthy", "hazardous", "hazardous",
    ]); // fmt: skip
  });

  it("thiếu thang hoặc giá trị → null (không đoán)", () => {
    expect(levelByValue(undefined, 50)).toBeNull();
    expect(levelByValue(SCALE.items, null)).toBeNull();
    expect(levelByKey(SCALE.items, null)).toBeNull();
  });

  it("mất kết nối chỉ áp dụng cho trạm thật", () => {
    expect(isOffline({ online: false, is_simulated: false })).toBe(true);
    expect(isOffline({ online: false, is_simulated: true })).toBe(false);
  });

  it("ưu tiên AQI giờ kể cả 0, dùng tức thời khi AQI giờ null, và không đoán màu khi thiếu thang", () => {
    const st = station();
    expect(getStationAqi({ ...st, hourly: { ...st.hourly!, aqi: 0 } }, SCALE.items)).toMatchObject({
      value: 0, source: "hourly", level: { level: "good" },
    });
    expect(getStationAqi({ ...st, hourly: { ...st.hourly!, aqi: null } }, SCALE.items)).toMatchObject({
      value: 30, source: "instant", level: { level: "good" },
    });
    expect(getStationAqi({ ...st, hourly: null, latest: null }, SCALE.items)).toEqual({ value: null, source: null, level: null });
    expect(getStationAqi(st, undefined)).toEqual({ value: 52, source: "hourly", level: null });
  });
});
