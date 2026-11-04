import { describe, expect, it } from "vitest";
import { adminKeysFor } from "./useAdminLive";

describe("adminKeysFor", () => {
  it("sự kiện Admin làm mới đúng nhóm cache", () => {
    expect(adminKeysFor("device_discovered")).toContainEqual(["admin", "pending"]);
    expect(adminKeysFor("ingest_batch")).toEqual([["admin", "ingest"], ["admin", "overview"]]);
    expect(adminKeysFor("forecast_run")).toContainEqual(["admin", "forecast"]);
    expect(adminKeysFor("alert_opened")).toEqual([["admin", "alerts"], ["admin", "overview"]]);
    expect(adminKeysFor("alert_resolved")).toContainEqual(["admin", "alerts"]);
    expect(adminKeysFor("device_status")).toContainEqual(["admin", "gateways"]);
    expect(adminKeysFor("lạ")).toEqual([]);
  });
});
