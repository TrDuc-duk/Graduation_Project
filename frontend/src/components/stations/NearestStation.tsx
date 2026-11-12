import { LocateFixed } from "lucide-react";
import { useState } from "react";
import { fetchNearest } from "@/api/public";
import { formatNumber } from "@/lib/format";

export type NearestState = { kind: "idle" } | { kind: "busy" } | { kind: "done"; text: string } | { kind: "error"; text: string };

/** Trạng thái của nút định vị, đặt ở trang (không mất khi đổi trạm). */
export const useNearestState = () => useState<NearestState>({ kind: "idle" });

/** "1,2 km" hoặc "350 m". */
export function formatDistance(m: number): string {
  return m >= 1000 ? `${formatNumber(m / 1000, 1)} km` : `${Math.round(m)} m`;
}

/**
 * Nút "Dùng vị trí của tôi": hỏi vị trí của trình duyệt một lần, chọn trạm công khai gần nhất.
 * Tọa độ chỉ gửi kèm một request tìm trạm, không lưu ở trình duyệt hay máy chủ. Bị từ chối hoặc lỗi → giữ trạm
 * đang xem (mặc định của hệ thống) và nói rõ lý do. Trạng thái do trang giữ (`useNearestState`) để thông báo không
 * mất khi trang chuyển sang trạm mới.
 */
export function NearestStation({ onSelect, state, setState }: {
  onSelect: (code: string) => void;
  state: NearestState;
  setState: (s: NearestState) => void;
}) {
  const locate = () => {
    if (!("geolocation" in navigator)) {
      setState({ kind: "error", text: "Trình duyệt không hỗ trợ định vị; đang hiển thị trạm mặc định." });
      return;
    }
    setState({ kind: "busy" });
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const [near] = (await fetchNearest(coords.latitude, coords.longitude)).items;
          if (!near) {
            setState({ kind: "error", text: "Chưa có trạm công khai nào để so khoảng cách." });
            return;
          }
          onSelect(near.id);
          setState({ kind: "done", text: `Trạm gần bạn nhất: ${near.name} (${near.id}), cách khoảng ${formatDistance(near.distance_m)}.` });
        } catch {
          setState({ kind: "error", text: "Không tìm được trạm gần bạn lúc này; đang hiển thị trạm đã chọn." });
        }
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        setState({
          kind: "error",
          text: denied
            ? "Bạn chưa cho phép truy cập vị trí; đang hiển thị trạm mặc định."
            : "Không lấy được vị trí; đang hiển thị trạm đã chọn.",
        });
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  };

  return (
    <div className="nearest">
      <button type="button" className="btn btn--ghost" onClick={locate} disabled={state.kind === "busy"}>
        <LocateFixed size={18} aria-hidden="true" />
        {state.kind === "busy" ? "Đang tìm trạm gần bạn…" : "Dùng vị trí của tôi"}
      </button>
      <p className={`nearest__msg ${state.kind === "error" ? "nearest__msg--warn" : ""}`} role="status" aria-live="polite">
        {state.kind === "done" || state.kind === "error" ? state.text : ""}
      </p>
    </div>
  );
}
