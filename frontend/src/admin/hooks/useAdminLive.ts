import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { adminKeys } from "@/admin/api/client";
import { endSession, refreshSession } from "@/admin/auth/session";
import { useAuth } from "@/admin/auth/store";
import { type AlertToastData, showAlertToast } from "@/admin/hooks/alertToast";
import { type SseStatus, useSse } from "@/hooks/useSse";

const FLUSH_MS = 300;

/** Nhóm cache Admin cần làm mới theo sự kiện của `/stream/admin` (backend_design 12.5). */
export function adminKeysFor(name: string): QueryKey[] {
  const k = (...parts: string[]) => [...adminKeys.all, ...parts];
  switch (name) {
    case "device_discovered":
      return [k("pending"), k("overview"), k("gateways"), k("nodes")];
    case "ingest_batch":
      return [k("ingest"), k("overview")];
    case "forecast_run":
    case "forecast":
      return [k("forecast"), k("overview")];
    case "measurement":
    case "hourly":
    case "station_status":
      return [k("nodes"), k("overview")];
    case "alert_opened":
    case "alert_updated":
    case "alert_resolved":
      return [k("alerts"), k("overview")];
    case "device_status":
      return [k("nodes"), k("gateways"), k("overview")];
    case "job_run":
      return [k("system")];
    default:
      return [];
  }
}

/**
 * Một kết nối `/stream/admin` (Bearer) cho cả layout Admin, đọc token mới nhất mỗi lần nối. Sự kiện → làm mới cache
 * Admin (gom 300 ms). `auth_end`: `expired` → refresh một lần rồi nối lại bằng token mới; `revoked` → kết thúc phiên
 * (về đăng nhập, không refresh). Mở kết nối bị 401 → refresh; refresh thất bại → kết thúc phiên.
 */
export function useAdminLive(): SseStatus {
  const client = useQueryClient();
  const status = useAuth((s) => s.status);
  const generation = useAuth((s) => s.generation);
  const pending = useRef(new Map<string, QueryKey>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const flushLater = (keys: QueryKey[]) => {
    for (const key of keys) pending.current.set(JSON.stringify(key), key);
    if (!keys.length || timer.current !== undefined) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      for (const queryKey of pending.current.values()) void client.invalidateQueries({ queryKey });
      pending.current.clear();
    }, FLUSH_MS);
  };

  return useSse({
    path: status === "authenticated" ? "/stream/admin" : null,
    restartKey: generation,
    headers: () => {
      const token = useAuth.getState().accessToken;
      return token ? { Authorization: `Bearer ${token}` } : ({} as Record<string, string>);
    },
    onEvent: (name, data) => {
      if (name === "auth_end") {
        if ((data as { reason?: string } | null)?.reason === "revoked") endSession("revoked");
        else void refreshSession().catch(() => endSession("expired"));
        return;
      }
      if (name === "alert_opened") showAlertToast(data as AlertToastData);
      flushLater(adminKeysFor(name));
    },
    onResync: () => void client.invalidateQueries({ queryKey: adminKeys.all }),
    onAuthError: () => void refreshSession().catch(() => endSession("expired")),
  });
}
