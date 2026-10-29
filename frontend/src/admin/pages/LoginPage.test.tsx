import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { RequireAuth } from "@/admin/auth/guards";
import { useAuth } from "@/admin/auth/store";
import { LoginPage } from "./LoginPage";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function renderAt(url: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/admin/login" element={<><LoginPage /><Where /></>} />
          <Route element={<RequireAuth />}>
            <Route path="/admin/*" element={<Where />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => useAuth.getState().endSession(null));
afterEach(() => vi.unstubAllGlobals());

describe("đăng nhập Admin", () => {
  it("chưa đăng nhập → /admin/login kèm next; đăng nhập xong quay về đúng trang", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.endsWith("/login")
        ? json(200, { access_token: "t", token_type: "bearer", expires_at: "2099-01-01T00:00:00+07:00", user: { id: 1, username: "admin", full_name: null, role: "admin" } })
        : json(500, {}),
    ));
    renderAt("/admin/nodes?status=pending");
    expect(await screen.findByRole("heading", { name: "Đăng nhập quản trị" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/admin/login?next=%2Fadmin%2Fnodes%3Fstatus%3Dpending");
    await userEvent.type(screen.getByLabelText("Tên đăng nhập"), "admin");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), "mat-khau-1234");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/admin/nodes?status=pending"));
  });

  it("sai mật khẩu: thông điệp backend cạnh form, xóa ô mật khẩu", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(401, { error: { code: "INVALID_CREDENTIALS", message: "Sai tên đăng nhập hoặc mật khẩu." } })));
    renderAt("/admin/login");
    await userEvent.type(screen.getByLabelText("Tên đăng nhập"), "admin");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), "sai");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sai tên đăng nhập hoặc mật khẩu.");
    expect(screen.getByLabelText("Mật khẩu")).toHaveValue("");
  });

  it("bị khóa 423: ghi rõ thời điểm thử lại", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(423, { error: { code: "ACCOUNT_LOCKED", message: "Tài khoản tạm khóa.", details: { locked_until: "2026-10-15T14:15:00+07:00" } } })));
    renderAt("/admin/login");
    await userEvent.type(screen.getByLabelText("Tên đăng nhập"), "admin");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), "sai");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tài khoản tạm khóa. Thử lại sau 15/10 14:15:00.");
  });

  it("phiên bị thu hồi: trang đăng nhập báo lý do", async () => {
    useAuth.getState().endSession("revoked");
    renderAt("/admin/login");
    expect(screen.getByRole("status")).toHaveTextContent("Phiên đăng nhập đã kết thúc");
  });
});
