// Render một trang công khai với QueryClient, router và Outlet context như AppLayout; fetch giả theo đường dẫn API.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { vi } from "vitest";
import type { PublicLive } from "@/hooks/usePublicLive";

export type Routes = Record<string, unknown | { status: number; body: unknown }>;

/** fetch giả: khóa là đường dẫn sau /api/v1 (bỏ query); giá trị là JSON 200 hoặc {status, body}. */
export function mockApi(routes: Routes) {
  const fetchMock = vi.fn(async (input: string) => {
    const path = new URL(input, "http://x").pathname.replace(/^\/api\/v1/, "");
    if (!(path in routes)) return new Response(JSON.stringify({ error: { code: "NOT_MOCKED", message: path } }), { status: 500 });
    const r = routes[path] as { status?: number; body?: unknown };
    const withStatus = r && typeof r === "object" && "status" in r && "body" in r;
    return new Response(JSON.stringify(withStatus ? r.body : r), {
      status: withStatus ? r.status : 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export function renderPage(page: ReactElement, url: string, live: PublicLive = { status: "open", refetchMs: 300_000 }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route element={<Outlet context={live} />}>
            <Route path="*" element={page} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
