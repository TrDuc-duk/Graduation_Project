import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminRequest } from "@/admin/api/client";
import { safeNext } from "./guards";
import { refreshSession } from "./session";
import { useAuth } from "./store";

const USER = { id: 1, username: "admin", full_name: null, role: "admin" as const };
const token = (n: number) => ({ access_token: `t${n}`, token_type: "bearer", expires_at: "2099-01-01T00:00:00+07:00", user: USER });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const err = (status: number, code: string) => json(status, { error: { code, message: code } });

beforeEach(() => useAuth.getState().endSession(null));
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
});

describe("safeNext", () => {
  it("chỉ nhận route nội bộ của khu Admin", () => {
    expect(safeNext("/admin/nodes?status=pending")).toBe("/admin/nodes?status=pending");
    for (const bad of [null, "", "https://evil.com", "//evil.com", "/", "/admin\\..\\x", "/admin/login", "javascript:alert(1)"]) {
      expect(safeNext(bad)).toBe("/admin");
    }
  });
});

describe("refreshSession", () => {
  it("nhiều lời gọi đồng thời chỉ gửi một refresh, kèm cookie", async () => {
    const fetchMock = vi.fn(async () => json(200, token(1)));
    vi.stubGlobal("fetch", fetchMock);
    const results = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect(results).toEqual([true, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["/api/v1/auth/refresh", expect.objectContaining({ method: "POST", credentials: "include" })]);
    expect(useAuth.getState().accessToken).toBe("t1");
  });

  it("chờ khóa Web Locks mà tab khác đã refresh xong → dùng token đó, không refresh thêm", async () => {
    const fetchMock = vi.fn(async () => json(200, token(9)));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (_name: string, _opts: unknown, fn: () => Promise<boolean>) => {
          useAuth.getState().setSession("from-other-tab", Date.now() + 1_800_000, USER); // BroadcastChannel tới trước
          return fn();
        },
      },
    });
    expect(await refreshSession()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAuth.getState().accessToken).toBe("from-other-tab");
  });

  it("refresh bị từ chối → kết thúc phiên; lỗi máy chủ thì không coi là hết phiên", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => err(401, "INVALID_REFRESH")));
    expect(await refreshSession()).toBe(false);
    expect([useAuth.getState().status, useAuth.getState().endReason]).toEqual(["anonymous", "expired"]);
    useAuth.getState().setSession("t", Date.now() + 1000, USER);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 502 })));
    await expect(refreshSession()).rejects.toMatchObject({ offline: true });
    expect(useAuth.getState().status).toBe("authenticated");
  });
});

describe("adminRequest", () => {
  it("401 UNAUTHORIZED → refresh một lần rồi gửi lại bằng token mới", async () => {
    useAuth.getState().setSession("old", Date.now() + 1000, USER);
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return json(200, token(2));
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === "Bearer t2" ? json(200, { ok: 1 }) : err(401, "UNAUTHORIZED");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await adminRequest("/admin/overview")).toEqual({ ok: 1 });
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual(["/api/v1/admin/overview", "/api/v1/auth/refresh", "/api/v1/admin/overview"]);
  });

  it("SESSION_REVOKED → về đăng nhập ngay, không refresh", async () => {
    useAuth.getState().setSession("t", Date.now() + 1000, USER);
    const fetchMock = vi.fn(async () => err(401, "SESSION_REVOKED"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(adminRequest("/admin/nodes")).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([useAuth.getState().status, useAuth.getState().endReason]).toEqual(["anonymous", "revoked"]);
  });

  it("lỗi 401 nghiệp vụ (sai mật khẩu hiện tại) và 403 không đụng tới phiên", async () => {
    useAuth.getState().setSession("t", Date.now() + 1000, USER);
    vi.stubGlobal("fetch", vi.fn(async () => err(401, "INVALID_CREDENTIALS")));
    await expect(adminRequest("/auth/change-password", { method: "POST", body: {} })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    vi.stubGlobal("fetch", vi.fn(async () => err(403, "FORBIDDEN")));
    await expect(adminRequest("/admin/models/rescan", { method: "POST" })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(useAuth.getState().status).toBe("authenticated");
  });
});
