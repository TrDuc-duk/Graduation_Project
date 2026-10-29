// Render một trang Admin cho Vitest: phiên giả (vai trò chọn được), QueryClient, router; fetch giả theo "METHOD path".
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { vi } from "vitest";
import { type Role, useAuth } from "@/admin/auth/store";

type Reply = unknown | { status: number; body: unknown };

/** Khóa: "GET /admin/overview" (bỏ query) hoặc chỉ đường dẫn (mọi method). Trả mock để kiểm tra lời gọi. */
export function mockAdminApi(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = new URL(input, "http://x").pathname.replace(/^\/api\/v1/, "");
    const r = routes[`${init.method ?? "GET"} ${path}`] ?? routes[path];
    if (r === undefined) return new Response(JSON.stringify({ error: { code: "NOT_MOCKED", message: `${init.method ?? "GET"} ${path}` } }), { status: 500 });
    const full = r && typeof r === "object" && "status" in r && "body" in r ? (r as { status: number; body: unknown }) : { status: 200, body: r };
    return new Response(JSON.stringify(full.body), { status: full.status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Các lời gọi tới fetch dạng ["METHOD path", body]. */
export function calls(fetchMock: ReturnType<typeof mockAdminApi>): [string, unknown][] {
  return fetchMock.mock.calls.map(([u, init]) => {
    const i = (init ?? {}) as RequestInit;
    const path = new URL(String(u), "http://x").pathname.replace(/^\/api\/v1/, "");
    return [`${i.method ?? "GET"} ${path}`, typeof i.body === "string" ? JSON.parse(i.body) : i.body];
  });
}

export function renderAdmin(page: ReactElement, { url = "/", path = "*", role = "admin" as Role } = {}) {
  useAuth.getState().setSession("token", Date.now() + 1_800_000, { id: 1, username: "tester", full_name: null, role });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
