import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2, LogOut } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { endSession } from "@/admin/auth/session";
import { useAuth } from "@/admin/auth/store";
import { AdminPageHeader, ErrorPanel, FLUSH_TABLE, LoadingRows } from "@/admin/components/states";
import { Badge } from "@/admin/components/ui/badge";
import { Button } from "@/admin/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { formatDateTime } from "@/lib/format";

interface SessionOut {
  sid: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_agent: string | null;
  ip: string | null;
  current: boolean;
}

const MIN_PASSWORD = 10; // backend_design 11.7

/** Trang tài khoản: thông tin, đổi mật khẩu (đăng xuất mọi nơi), các phiên đăng nhập của CHÍNH MÌNH. */
export function ProfilePage() {
  const user = useAuth((s) => s.user);
  return (
    <>
      <AdminPageHeader title="Tài khoản & phiên" description={`${user?.full_name ?? user?.username} · ${user?.role === "admin" ? "Quản trị viên" : "Vận hành"}`} />
      <div className="tw:grid tw:grid-cols-1 tw:gap-4 tw:xl:grid-cols-[22rem_minmax(0,1fr)]">
        <ChangePassword />
        <Sessions />
      </div>
    </>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const tooShort = next.length > 0 && next.length < MIN_PASSWORD;
  const change = useMutation({
    mutationFn: () => adminRequest<{ ok: boolean }>("/auth/change-password", { method: "POST", body: { current_password: current, new_password: next } }),
    onSuccess: () => endSession("password_changed"), // backend thu hồi mọi phiên, kể cả phiên này
    onError: (err) => setError(err instanceof ApiError ? err.message : "Không đổi được mật khẩu"),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    change.mutate();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="tw:flex tw:items-center tw:gap-2"><KeyRound className="tw:size-4" aria-hidden="true" /> Đổi mật khẩu</CardTitle>
        <CardDescription>Đổi xong, mọi phiên (kể cả phiên này) đăng xuất; đăng nhập lại bằng mật khẩu mới.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
          <div className="tw:grid tw:gap-2">
            <Label htmlFor="current-password">Mật khẩu hiện tại</Label>
            <Input id="current-password" type="password" autoComplete="current-password" value={current}
                   onChange={(e) => setCurrent(e.target.value)} aria-invalid={Boolean(error)}
                   aria-describedby={error ? errorId : undefined} />
          </div>
          <div className="tw:grid tw:gap-2">
            <Label htmlFor="new-password">Mật khẩu mới</Label>
            <Input id="new-password" type="password" autoComplete="new-password" value={next}
                   onChange={(e) => setNext(e.target.value)} aria-invalid={tooShort} aria-describedby="new-password-hint" />
            <p id="new-password-hint" className={tooShort ? "tw:text-sm tw:text-destructive" : "tw:text-sm tw:text-muted-foreground"}>
              Tối thiểu {MIN_PASSWORD} ký tự.
            </p>
          </div>
          {error && <p id={errorId} role="alert" className="tw:text-sm tw:text-destructive">{error}</p>}
          <Button type="submit" className="tw:justify-self-start" disabled={change.isPending || !current || next.length < MIN_PASSWORD}>
            {change.isPending && <Loader2 className="tw:animate-spin" aria-hidden="true" />} Đổi mật khẩu
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Sessions() {
  const client = useQueryClient();
  const key = [...adminKeys.all, "sessions"];
  const sessions = useQuery({ queryKey: key, queryFn: () => adminRequest<SessionOut[]>("/auth/sessions") });
  const revoke = useMutation({
    mutationFn: (sid: string) => adminRequest(`/auth/sessions/${sid}`, { method: "DELETE" }),
    onSuccess: (_, sid) => {
      if (sessions.data?.find((s) => s.sid === sid)?.current) endSession("logout");
      else void client.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Phiên đăng nhập</CardTitle>
        <CardDescription>Các thiết bị đang đăng nhập bằng tài khoản này; đăng xuất phiên lạ ngay tại đây.</CardDescription>
      </CardHeader>
      <CardContent className={FLUSH_TABLE}>
        {sessions.isPending && <LoadingRows rows={3} />}
        {sessions.isError && <ErrorPanel message={sessions.error.message} onRetry={() => void sessions.refetch()} />}
        {revoke.isError && <ErrorPanel message={(revoke.error as Error).message} />}
        {sessions.data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Thiết bị</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Hoạt động gần nhất</TableHead>
                <TableHead>Hết hạn</TableHead>
                <TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.data.map((s) => (
                <TableRow key={s.sid}>
                  <TableCell>
                    <span className="tw:flex tw:items-center tw:gap-2">
                      <span className="tw:max-w-56 tw:truncate" title={s.user_agent ?? ""}>{s.user_agent ?? "Không rõ"}</span>
                      {s.current && <Badge variant="secondary">Phiên này</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="tw:font-mono tw:text-xs">{s.ip ?? "—"}</TableCell>
                  <TableCell>{formatDateTime(s.last_seen_at)}</TableCell>
                  <TableCell>{formatDateTime(s.expires_at)}</TableCell>
                  <TableCell className="tw:text-right">
                    <Button variant="outline" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(s.sid)}>
                      <LogOut aria-hidden="true" /> Đăng xuất
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
