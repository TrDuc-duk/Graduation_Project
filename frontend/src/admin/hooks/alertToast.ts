import { create } from "zustand";

/** Dữ liệu của sự kiện SSE `alert_opened` (kênh Admin). */
export interface AlertToastData {
  alert_id: number;
  severity: "info" | "warning" | "critical";
  message: string;
}

interface AlertToastState {
  toast: AlertToastData | null;
  dismiss: () => void;
}

/** Cảnh báo mới nhất vừa mở, hiện thành thông báo nổi ở khung Admin (A4: SSE alert_opened → thông báo nổi). */
export const useAlertToast = create<AlertToastState>((set) => ({
  toast: null,
  dismiss: () => set({ toast: null }),
}));

/** Đặt thông báo nổi cho một cảnh báo vừa mở (thay thông báo đang hiện). */
export function showAlertToast(data: AlertToastData | null): void {
  if (data && typeof data.alert_id === "number") useAlertToast.setState({ toast: data });
}
