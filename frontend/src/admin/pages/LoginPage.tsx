import { Loader2, LogIn, Wind } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { safeNext } from "@/admin/auth/guards";
import { login } from "@/admin/auth/session";
import { type EndReason, useAuth } from "@/admin/auth/store";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { formatDateTime } from "@/lib/format";

const END_MESSAGE: Record<EndReason, string> = {
  logout: "Bạn đã đăng xuất.",
  revoked: "Phiên đăng nhập đã kết thúc (bị thu hồi, tài khoản bị khóa hoặc đổi mật khẩu ở nơi khác).",
  expired: "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.",
  password_changed: "Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.",
};

/** Lỗi đăng nhập → thông điệp hiển thị (bị khóa thì kèm thời điểm mở khóa). */
export function loginError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Không đăng nhập được, thử lại sau.";
  if (err.code === "ACCOUNT_LOCKED" && typeof err.details.locked_until === "string") {
    return `${err.message} Thử lại sau ${formatDateTime(err.details.locked_until)}.`;
  }
  return err.message;
}

/** Trang đăng nhập Admin (A1): thành công → về trang định mở (`next`, chỉ route nội bộ). */
export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const status = useAuth((s) => s.status);
  const endReason = useAuth((s) => s.endReason);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const errorId = useId();

  if (status === "authenticated") return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(loginError(err));
      setPassword("");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="admin-root tw:grid tw:min-h-dvh tw:place-items-center tw:bg-background tw:p-4">
      <Card className="tw:w-full tw:max-w-sm">
        <CardHeader>
          <span className="tw:mb-2 tw:grid tw:size-10 tw:place-items-center tw:rounded-md tw:bg-primary tw:text-primary-foreground">
            <Wind className="tw:size-5" aria-hidden="true" />
          </span>
          <h1 className="tw:text-lg tw:leading-none tw:font-semibold">Đăng nhập quản trị</h1>
          <CardDescription>Hệ thống giám sát chất lượng không khí</CardDescription>
        </CardHeader>
        <CardContent>
          {endReason && !error && (
            <p role="status" className="tw:mb-4 tw:rounded-md tw:bg-info-soft tw:p-3 tw:text-sm tw:text-info">
              {END_MESSAGE[endReason]}
            </p>
          )}
          <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
            <div className="tw:grid tw:gap-2">
              <Label htmlFor="username">Tên đăng nhập</Label>
              <Input id="username" autoComplete="username" required value={username}
                     onChange={(e) => setUsername(e.target.value)} aria-invalid={Boolean(error)}
                     aria-describedby={error ? errorId : undefined} />
            </div>
            <div className="tw:grid tw:gap-2">
              <Label htmlFor="password">Mật khẩu</Label>
              <Input id="password" type="password" autoComplete="current-password" required value={password}
                     onChange={(e) => setPassword(e.target.value)} aria-invalid={Boolean(error)}
                     aria-describedby={error ? errorId : undefined} />
            </div>
            {error && (
              <p id={errorId} role="alert" className="tw:text-sm tw:text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={pending || !username.trim() || !password}>
              {pending ? <Loader2 className="tw:animate-spin" aria-hidden="true" /> : <LogIn aria-hidden="true" />}
              Đăng nhập
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
