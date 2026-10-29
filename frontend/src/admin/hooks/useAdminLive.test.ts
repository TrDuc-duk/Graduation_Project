import { describe, expect, it } from "vitest";
import { adminKeysFor } from "./useAdminLive";

describe("adminKeysFor", () => {
  it("sự kiện Admin làm mới đúng nhóm cache", () => {
    expect(adminKeysFor("device_discovered")).toContainEqual(["admin", "pending"]);
    expect(adminKeysFor("ingest_batch")).toEqual([["admin", "ingest"], ["admin", "overview"]]);
    expect(adminKeysFor("forecast_run")).toContainEqual(["admin", "forecast"]);
    expect(adminKeysFor("lạ")).toEqual([]);
  });
});
