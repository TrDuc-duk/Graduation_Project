import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, MonitorSmartphone, Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { ApiError } from "@/api/client";
import { adminKeys, adminRequest } from "@/admin/api/client";
import { useAdminQuery } from "@/admin/api/hooks";
import type { UserRow, UserSession } from "@/admin/api/types";
import { useAuth } from "@/admin/auth/store";
import { ConfirmAction, NativeSelect } from "@/admin/components/common";
import { AdminPageHeader, DataPanel, EmptyPanel, ErrorPanel, LoadingRows, Notice } from "@/admin/components/states";
import { Badge } from "@/admin/components/ui/badge";
import { Button } from "@/admin/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/admin/components/ui/dialog";
import { Input } from "@/admin/components/ui/input";
import { Label } from "@/admin/components/ui/label";
import { Switch } from "@/admin/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/admin/components/ui/table";
import { ROLE } from "@/admin/lib/labels";
import { cn } from "@/admin/lib/utils";
import { formatDateTime } from "@/lib/format";

const MIN_PASSWORD = 10; // backend_design 11.7
const USERNAME = /^[a-z0-9._-]{3,50}$/;
const KEY = [...adminKeys.all, "users"];
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Thao tác không thành công");
const ROLE_OPTIONS = Object.entries(ROLE).map(([value, label]) => ({ value, label }));

type Dialogs = { kind: "edit"; user: UserRow | null } | { kind: "password"; user: UserRow } | { kind: "sessions"; user: UserRow } | null;

/** Người dùng (A9, chỉ admin): thêm/sửa/khóa/xóa tài khoản, đặt lại mật khẩu, xem và thu hồi phiên đăng nhập. */
export function UsersPage() {
  const client = useQueryClient();
  const me = useAuth((s) => s.user);
  const users = useAdminQuery<{ items: UserRow[] }>("users", "/admin/users");
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (u: UserRow) => adminRequest(`/admin/users/${u.id}`, { method: "DELETE" }),
    onSuccess: (_, u) => {
      void client.invalidateQueries({ queryKey: KEY });
      setNotice(`Đã xóa tài khoản ${u.username}.`);
    },
  });
  const done = (msg: string) => {
    setDialog(null);
    setNotice(msg);
    void client.invalidateQueries({ queryKey: KEY });
  };
  return (
    <>
      <AdminPageHeader
        title="Người dùng"
        description="Tài khoản đăng nhập khu quản trị. Khóa tài khoản hoặc đặt lại mật khẩu sẽ đăng xuất người đó khỏi mọi thiết bị."
        actions={<Button onClick={() => setDialog({ kind: "edit", user: null })}><Plus aria-hidden="true" /> Thêm người dùng</Button>}
      />
      <Notice message={notice} />
      {remove.isError && <div className="tw:mb-4"><ErrorPanel message={errorText(remove.error)} /></div>}
      <DataPanel title="Tài khoản" description="Quản trị viên quản lý người dùng và cấu hình; vận hành xử lý thiết bị, cảnh báo, dữ liệu.">
        {users.isPending && <LoadingRows />}
        {users.isError && <ErrorPanel message={users.error.message} onRetry={() => void users.refetch()} />}
        {users.data && users.data.items.length === 0 && <EmptyPanel title="Chưa có tài khoản" />}
        {users.data && users.data.items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tên đăng nhập</TableHead>
                <TableHead>Họ tên</TableHead>
                <TableHead>Vai trò</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead>Đăng nhập gần nhất</TableHead>
                <TableHead className="tw:text-right">Phiên</TableHead>
                <TableHead><span className="tw:sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.data.items.map((u) => {
                const self = u.id === me?.id;
                return (
                  <TableRow key={u.id} className={u.is_active ? undefined : "tw:text-muted-foreground"}>
                    <TableCell>
                      <span className="tw:flex tw:items-center tw:gap-2 tw:font-medium">
                        {u.username} {self && <Badge variant="secondary">Bạn</Badge>}
                      </span>
                    </TableCell>
                    <TableCell>{u.full_name ?? "—"}</TableCell>
                    <TableCell>{ROLE[u.role]}</TableCell>
                    <TableCell><UserState u={u} /></TableCell>
                    <TableCell className="tw:tabular-nums">{u.last_login_at ? formatDateTime(u.last_login_at) : "Chưa đăng nhập"}</TableCell>
                    <TableCell className="tw:text-right tw:tabular-nums">{u.active_sessions}</TableCell>
                    <TableCell>
                      <span className="tw:flex tw:justify-end tw:gap-1">
                        <Button variant="ghost" size="icon" aria-label={`Sửa ${u.username}`} onClick={() => setDialog({ kind: "edit", user: u })}><Pencil aria-hidden="true" /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Đặt lại mật khẩu ${u.username}`} onClick={() => setDialog({ kind: "password", user: u })}><KeyRound aria-hidden="true" /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Phiên đăng nhập của ${u.username}`} onClick={() => setDialog({ kind: "sessions", user: u })}><MonitorSmartphone aria-hidden="true" /></Button>
                        {!self && (
                          <ConfirmAction
                            trigger={<Button variant="ghost" size="icon" aria-label={`Xóa ${u.username}`} disabled={remove.isPending}><Trash2 aria-hidden="true" /></Button>}
                            title={`Xóa tài khoản ${u.username}?`}
                            description="Người này bị đăng xuất ngay và không đăng nhập lại được. Nhật ký thao tác của họ vẫn được giữ."
                            confirmLabel="Xóa tài khoản"
                            destructive
                            onConfirm={() => remove.mutate(u)}
                          />
                        )}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      {dialog?.kind === "edit" && <UserDialog user={dialog.user} self={dialog.user?.id === me?.id} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === "password" && <PasswordDialog user={dialog.user} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === "sessions" && <SessionsDialog user={dialog.user} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Trạng thái tài khoản bằng chữ: hoạt động, đã khóa (admin khóa), tạm khóa đăng nhập (sai mật khẩu nhiều lần). */
function UserState({ u }: { u: UserRow }) {
  const [text, tone] = !u.is_active
    ? ["Đã khóa", "tw:bg-danger-soft tw:text-destructive"]
    : u.locked_until
      ? [`Tạm khóa đến ${formatDateTime(u.locked_until)}`, "tw:bg-warning-soft tw:text-warning"]
      : ["Hoạt động", "tw:bg-success-soft tw:text-success"];
  return (
    <span className={cn("tw:inline-flex tw:items-center tw:gap-1.5 tw:rounded-full tw:px-2 tw:py-0.5 tw:text-xs tw:font-medium tw:whitespace-nowrap", tone)}>
      <span className="tw:size-1.5 tw:rounded-full tw:bg-current" aria-hidden="true" />
      {text}
    </span>
  );
}

/** Thêm (tên đăng nhập, mật khẩu, vai trò, họ tên) hoặc sửa (họ tên, vai trò, khóa/mở) một tài khoản. Không tự hạ
 * quyền hay tự khóa mình (backend cũng chặn, kể cả bỏ admin hoạt động cuối cùng). */
function UserDialog({ user, self, onClose, onSaved }: { user: UserRow | null; self: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const id = useId();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState(user?.full_name ?? "");
  const [role, setRole] = useState<string>(user?.role ?? "operator");
  const [active, setActive] = useState(user?.is_active ?? true);
  const badUsername = !user && username.length > 0 && !USERNAME.test(username);
  const shortPassword = !user && password.length > 0 && password.length < MIN_PASSWORD;
  const ready = user ? true : USERNAME.test(username) && password.length >= MIN_PASSWORD;
  const save = useMutation({
    mutationFn: () => {
      const full_name = fullName.trim() || null;
      return user
        ? adminRequest(`/admin/users/${user.id}`, { method: "PATCH", body: self ? { full_name } : { full_name, role, is_active: active } })
        : adminRequest("/admin/users", { method: "POST", body: { username, password, role, full_name } });
    },
    onSuccess: () => onSaved(user ? `Đã lưu tài khoản ${user.username}.` : `Đã thêm tài khoản ${username}.`),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{user ? `Sửa tài khoản ${user.username}` : "Thêm người dùng"}</DialogTitle>
          <DialogDescription>
            {user ? "Khóa tài khoản sẽ đăng xuất người đó khỏi mọi thiết bị." : "Người dùng đăng nhập bằng tên và mật khẩu này; nên đổi mật khẩu sau lần đăng nhập đầu."}
          </DialogDescription>
        </DialogHeader>
        <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
          {!user && (
            <>
              <div className="tw:grid tw:gap-1.5">
                <Label htmlFor={`${id}-u`}>Tên đăng nhập</Label>
                <Input id={`${id}-u`} autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value.trim().toLowerCase())}
                       aria-invalid={badUsername} aria-describedby={`${id}-uh`} />
                <p id={`${id}-uh`} className={badUsername ? "tw:text-sm tw:text-destructive" : "tw:text-sm tw:text-muted-foreground"}>
                  3–50 ký tự: chữ thường, số, dấu chấm, gạch dưới, gạch ngang.
                </p>
              </div>
              <div className="tw:grid tw:gap-1.5">
                <Label htmlFor={`${id}-p`}>Mật khẩu</Label>
                <Input id={`${id}-p`} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
                       aria-invalid={shortPassword} aria-describedby={`${id}-ph`} />
                <p id={`${id}-ph`} className={shortPassword ? "tw:text-sm tw:text-destructive" : "tw:text-sm tw:text-muted-foreground"}>Tối thiểu {MIN_PASSWORD} ký tự.</p>
              </div>
            </>
          )}
          <div className="tw:grid tw:gap-1.5">
            <Label htmlFor={`${id}-n`}>Họ tên</Label>
            <Input id={`${id}-n`} value={fullName} maxLength={100} onChange={(e) => setFullName(e.target.value)} />
          </div>
          {self ? (
            <p className="tw:text-sm tw:text-muted-foreground">Không tự đổi vai trò hay tự khóa tài khoản của mình.</p>
          ) : (
            <>
              <NativeSelect label="Vai trò" value={role} onChange={setRole} options={ROLE_OPTIONS} />
              {user && (
                <div className="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:rounded-md tw:border tw:px-3 tw:py-2">
                  <Label htmlFor={`${id}-a`}>Cho phép đăng nhập</Label>
                  <Switch id={`${id}-a`} checked={active} onCheckedChange={setActive} />
                </div>
              )}
            </>
          )}
          {save.isError && <p role="alert" className="tw:text-sm tw:text-destructive">{errorText(save.error)}</p>}
          <div className="tw:flex tw:justify-end tw:gap-2 tw:border-t tw:pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>Hủy</Button>
            <Button type="submit" disabled={save.isPending || !ready}>{user ? "Lưu" : "Thêm người dùng"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Đặt mật khẩu mới cho người dùng (admin nhập); mọi phiên của người đó bị thu hồi. */
function PasswordDialog({ user, onClose, onSaved }: { user: UserRow; onClose: () => void; onSaved: (msg: string) => void }) {
  const id = useId();
  const [password, setPassword] = useState("");
  const short = password.length > 0 && password.length < MIN_PASSWORD;
  const save = useMutation({
    mutationFn: () => adminRequest(`/admin/users/${user.id}/reset-password`, { method: "POST", body: { new_password: password } }),
    onSuccess: () => onSaved(`Đã đặt lại mật khẩu cho ${user.username}; người này đã bị đăng xuất khỏi mọi thiết bị.`),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password.length >= MIN_PASSWORD) save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Đặt lại mật khẩu cho {user.username}</DialogTitle>
          <DialogDescription>Gửi mật khẩu mới cho người dùng qua kênh riêng. Mọi phiên đăng nhập hiện có của họ sẽ kết thúc.</DialogDescription>
        </DialogHeader>
        <form className="tw:grid tw:gap-4" onSubmit={submit} noValidate>
          <div className="tw:grid tw:gap-1.5">
            <Label htmlFor={`${id}-p`}>Mật khẩu mới</Label>
            <Input id={`${id}-p`} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
                   aria-invalid={short} aria-describedby={`${id}-h`} />
            <p id={`${id}-h`} className={short ? "tw:text-sm tw:text-destructive" : "tw:text-sm tw:text-muted-foreground"}>Tối thiểu {MIN_PASSWORD} ký tự.</p>
          </div>
          {save.isError && <p role="alert" className="tw:text-sm tw:text-destructive">{errorText(save.error)}</p>}
          <div className="tw:flex tw:justify-end tw:gap-2 tw:border-t tw:pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>Hủy</Button>
            <Button type="submit" disabled={save.isPending || password.length < MIN_PASSWORD}>Đặt lại mật khẩu</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Các phiên còn hiệu lực của một người dùng; thu hồi từng phiên. */
function SessionsDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const client = useQueryClient();
  const key = [...KEY, "sessions", user.id];
  const sessions = useQuery({ queryKey: key, queryFn: () => adminRequest<UserSession[]>(`/admin/users/${user.id}/sessions`) });
  const revoke = useMutation({
    mutationFn: (sid: string) => adminRequest(`/admin/users/${user.id}/sessions/${sid}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: KEY }), // gồm danh sách phiên và số phiên trong bảng
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tw:max-h-[90dvh] tw:overflow-y-auto tw:sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Phiên đăng nhập của {user.username}</DialogTitle>
          <DialogDescription>Thu hồi phiên lạ; người dùng phải đăng nhập lại trên thiết bị đó.</DialogDescription>
        </DialogHeader>
        {sessions.isPending && <LoadingRows rows={2} />}
        {sessions.isError && <ErrorPanel message={sessions.error.message} onRetry={() => void sessions.refetch()} />}
        {revoke.isError && <ErrorPanel message={errorText(revoke.error)} />}
        {sessions.data && sessions.data.length === 0 && <EmptyPanel title="Không có phiên nào đang hoạt động" />}
        {sessions.data && sessions.data.length > 0 && (
          <ul className="tw:grid tw:gap-2">
            {sessions.data.map((s) => (
              <li key={s.sid} className="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3 tw:rounded-md tw:border tw:px-3 tw:py-2">
                <div className="tw:min-w-0 tw:flex-1 tw:text-sm">
                  <p className="tw:flex tw:items-center tw:gap-2 tw:font-medium">
                    <span className="tw:truncate" title={s.user_agent ?? ""}>{s.user_agent ?? "Không rõ thiết bị"}</span>
                    {s.current && <Badge variant="secondary">Phiên của bạn</Badge>}
                  </p>
                  <p className="tw:text-muted-foreground">
                    <span className="tw:font-mono tw:text-xs">{s.ip ?? "—"}</span> · hoạt động {formatDateTime(s.last_seen_at)} · hết hạn {formatDateTime(s.expires_at)}
                  </p>
                </div>
                {!s.current && (
                  <Button variant="outline" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(s.sid)}>
                    <LogOut aria-hidden="true" /> Thu hồi
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
