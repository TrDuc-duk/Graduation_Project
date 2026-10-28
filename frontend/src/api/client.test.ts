import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldRetry } from "@/lib/queryClient";
import { ApiError, request } from "./client";

afterEach(() => vi.unstubAllGlobals());

const json = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("request", () => {
  it("chuẩn hóa lỗi backend thành {code, message, status, details}", async () => {
    vi.stubGlobal("fetch", json(422, { error: { code: "RANGE_TOO_LARGE", message: "Quá dài", details: { max_days: 2 } } }));
    const err = (await request("/public/x").catch((e) => e)) as ApiError;
    expect([err.code, err.message, err.status, err.offline, err.details]).toEqual(["RANGE_TOO_LARGE", "Quá dài", 422, false, { max_days: 2 }]);
  });

  it("503 có thân lỗi của backend (vd thời tiết) không phải mất kết nối; 502 của proxy là mất kết nối", async () => {
    vi.stubGlobal("fetch", json(503, { error: { code: "WEATHER_UNAVAILABLE", message: "x" } }));
    expect(((await request("/w").catch((e) => e)) as ApiError).offline).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    const err = (await request("/w").catch((e) => e)) as ApiError;
    expect([err.code, err.offline]).toEqual(["HTTP_502", true]);
  });

  it("lỗi mạng → NETWORK offline; hủy request → giữ AbortError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const err = (await request("/x").catch((e) => e)) as ApiError;
    expect([err.code, err.offline]).toEqual(["NETWORK", true]);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("aborted", "AbortError"))));
    expect(((await request("/x").catch((e) => e)) as Error).name).toBe("AbortError");
  });

  it("gửi Accept-Language và JSON body", async () => {
    const fetchMock = json(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    expect(await request("/a", { method: "POST", body: { x: 1 } })).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/a");
    expect(init.headers).toMatchObject({ "Accept-Language": "vi", "Content-Type": "application/json" });
    expect(init.body).toBe('{"x":1}');
  });
});

describe("shouldRetry", () => {
  it("thử lại tối đa 2 lần khi mất mạng/5xx, không thử lại 4xx", () => {
    expect(shouldRetry(0, new ApiError("x", "NETWORK", true))).toBe(true);
    expect(shouldRetry(1, new ApiError("x", "HTTP_500", false, 500))).toBe(true);
    expect(shouldRetry(2, new ApiError("x", "HTTP_500", false, 500))).toBe(false);
    expect(shouldRetry(0, new ApiError("x", "STATION_NOT_FOUND", false, 404))).toBe(false);
  });
});
