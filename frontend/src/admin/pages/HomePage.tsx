import { Link } from "react-router";
import { useAuth } from "@/admin/auth/store";
import { AdminPageHeader } from "@/admin/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/admin/components/ui/card";

/** Trang đầu khu quản trị khi chưa có trang Tổng quan (E4a thay bằng số liệu thật). */
export function HomePage() {
  const user = useAuth((s) => s.user);
  return (
    <>
      <AdminPageHeader title="Khu quản trị" description={`Xin chào ${user?.full_name ?? user?.username}.`} />
      <Card>
        <CardHeader>
          <CardTitle>Tài khoản</CardTitle>
          <CardDescription>Quản lý mật khẩu và các phiên đăng nhập của bạn.</CardDescription>
        </CardHeader>
        <CardContent>
          <Link className="tw:text-sm tw:font-medium tw:text-primary tw:underline-offset-4 tw:hover:underline" to="/admin/profile">
            Mở trang Tài khoản & phiên
          </Link>
        </CardContent>
      </Card>
    </>
  );
}
