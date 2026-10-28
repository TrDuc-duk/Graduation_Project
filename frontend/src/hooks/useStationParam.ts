import { useCallback } from "react";
import { useSearchParams } from "react-router";

const CODE = /^ST\d{3,}$/;

/**
 * Trạm đang xem trên URL: `?station=ST001` (mã công khai). Link cũ `?node=<id>` dùng ID nội bộ, không có ánh xạ
 * công khai nên chỉ báo `legacyNode` để trang hướng dẫn chọn trạm (không tự đoán trạm).
 */
export function useStationParam() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("station")?.trim().toUpperCase() ?? null;
  const code = raw && CODE.test(raw) ? raw : null;
  const legacyNode = !raw && params.has("node");

  const select = useCallback(
    (next: string | null) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.delete("node");
          if (next) out.set("station", next);
          else out.delete("station");
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { code, invalid: Boolean(raw) && !code, legacyNode, select };
}
