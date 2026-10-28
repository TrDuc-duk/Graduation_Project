import { describe, expect, it } from "vitest";
import { station } from "@/test/fixtures";
import { byHourlyAqi, fromGeoJson } from "./MapPage";

describe("MapPage helpers", () => {
  it("GeoJSON → trạm: tọa độ từ geometry [kinh độ, vĩ độ]", () => {
    const { latitude: _a, longitude: _b, ...props } = station();
    const [s] = fromGeoJson({ type: "FeatureCollection", features: [{ type: "Feature", id: "ST001", geometry: { type: "Point", coordinates: [105.84, 21.01] }, properties: props }] });
    expect([s.id, s.latitude, s.longitude]).toEqual(["ST001", 21.01, 105.84]);
  });

  it("xếp theo AQI giờ giảm dần; trạm thật mất kết nối hoặc chưa có AQI giờ xuống cuối; mô phỏng không bị coi là mất kết nối", () => {
    const hourly = (aqi: number | null) => ({ hour_end: "x", aqi, level: null, dominant: null, n_samples: 1, coverage: 1 });
    const list = [
      station({ id: "A", hourly: hourly(80) }),
      station({ id: "B", hourly: hourly(200), online: false }),
      station({ id: "C", hourly: hourly(120) }),
      station({ id: "D", hourly: null }),
      station({ id: "E", hourly: hourly(150), online: false, is_simulated: true }),
    ].sort(byHourlyAqi);
    expect(list.map((s) => s.id)).toEqual(["E", "C", "A", "B", "D"]);
  });
});
