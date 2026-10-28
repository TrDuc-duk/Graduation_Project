import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicKeys } from "@/api/public";
import { createInvalidator, keysFor } from "./usePublicLive";

afterEach(() => vi.useRealTimers());

describe("keysFor", () => {
  it("measurement làm mới chi tiết trạm và danh sách, không đụng dự báo", () => {
    const keys = keysFor("measurement", { type: "measurement", station_id: "ST001" });
    expect(keys).toContainEqual(publicKeys.station("ST001"));
    expect(keys).toContainEqual(publicKeys.geojson());
    expect(keys).not.toContainEqual(publicKeys.forecast("ST001"));
  });

  it("hourly làm mới cả chuỗi thời gian của trạm; forecast chỉ làm mới dự báo", () => {
    expect(keysFor("hourly", { station_id: "ST001" })).toContainEqual(["public", "vi", "station", "ST001", "series"]);
    expect(keysFor("forecast", { station_id: "ST002" })).toEqual([publicKeys.forecast("ST002")]);
  });

  it("sự kiện lạ hoặc thiếu trạm → không làm gì", () => {
    expect(keysFor("job_run", { station_id: "ST001" })).toEqual([]);
    expect(keysFor("hourly", {})).toEqual([]);
  });
});

describe("createInvalidator", () => {
  it("gom sự kiện dồn dập: mỗi khóa làm mới một lần sau FLUSH_MS", () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const inv = createInvalidator(client, 300);
    for (let i = 0; i < 20; i++) inv.add(keysFor("measurement", { station_id: "ST001" }));
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(spy).toHaveBeenCalledTimes(4); // chi tiết trạm, danh sách, geojson, tổng quan
    inv.add([publicKeys.forecast("ST001")]);
    vi.advanceTimersByTime(300);
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it("resync/kết nối lại: bỏ hàng chờ và làm mới mọi query công khai", () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const inv = createInvalidator(client, 300);
    inv.add(keysFor("measurement", { station_id: "ST001" }));
    inv.all();
    vi.advanceTimersByTime(1_000);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ queryKey: publicKeys.all });
  });
});
