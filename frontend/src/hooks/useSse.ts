import { type EventSourceMessage, fetchEventSource } from "@microsoft/fetch-event-source";
import { useEffect, useRef, useState } from "react";
import { ADMIN_LANG, API_BASE } from "@/api/client";

/**
 * Trạng thái kết nối SSE:
 * - connecting/open/reconnecting: đang hoạt động;
 * - limited: backend trả 429 SSE_LIMIT → trang làm mới bằng REST mỗi 60 giây, thử mở lại sau `limitedRetryMs`;
 * - paused: tab ẩn quá 5 phút nên đã đóng; hiện lại thì mở lại và tải lại dữ liệu;
 * - closed: lỗi không thử lại được (vd 401/403/404) hoặc chưa bật.
 */
export type SseStatus = "connecting" | "open" | "reconnecting" | "limited" | "paused" | "closed";

export interface SseOptions {
  /** Đường dẫn dưới API_BASE (vd "/stream/public"); null = không mở kết nối. */
  path: string | null;
  /** Header thêm cho mỗi lần kết nối (vd Bearer của Admin), đọc lại mỗi lần nối lại. */
  headers?: () => Record<string, string>;
  /** Một sự kiện (bỏ `ready`, `resync`). */
  onEvent: (name: string, data: unknown) => void;
  /** Cần tải lại REST: kết nối lại sau khi mất, nhận `resync`, mở lại sau khi tab ẩn lâu. */
  onResync: () => void;
  /** Lỗi xác thực (401/403) khi mở kết nối. */
  onAuthError?: (status: number) => void;
  hiddenCloseMs?: number;
  limitedRetryMs?: number;
  /** Đổi giá trị này thì đóng và mở lại kết nối (vd có access token mới cho kênh Admin). */
  restartKey?: unknown;
}

export const HIDDEN_CLOSE_MS = 5 * 60_000; // frontend_design 5.2: tab ẩn quá 5 phút thì đóng SSE
export const LIMITED_RETRY_MS = 5 * 60_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

class StopError extends Error {} // dừng hẳn, không để thư viện tự thử lại
class RetryError extends Error {} // server đóng stream: thử lại theo backoff

/** Thời gian chờ trước lần nối lại thứ `attempt` (bắt đầu từ 1): 1, 2, 4… tối đa 30 giây, có nhiễu ±20 %. */
export function backoffMs(attempt: number, random = Math.random): number {
  const base = Math.min(BACKOFF_MIN_MS * 2 ** (attempt - 1), BACKOFF_MAX_MS);
  return Math.round(base * (0.8 + random() * 0.4));
}

/**
 * Mở một kết nối SSE qua fetch streaming (đọc được mã HTTP và gửi được header), tự nối lại khi rớt.
 * Đóng khi unmount, đổi `path` hoặc effect chạy lại (StrictMode): luôn chỉ có một kết nối sống.
 */
export function useSse({
  path,
  headers,
  onEvent,
  onResync,
  onAuthError,
  hiddenCloseMs = HIDDEN_CLOSE_MS,
  limitedRetryMs = LIMITED_RETRY_MS,
  restartKey,
}: SseOptions): SseStatus {
  const [status, setStatus] = useState<SseStatus>(path ? "connecting" : "closed");
  const handlers = useRef({ onEvent, onResync, onAuthError, headers });
  handlers.current = { onEvent, onResync, onAuthError, headers };

  useEffect(() => {
    if (!path) {
      setStatus("closed");
      return;
    }
    let controller: AbortController | null = null;
    let opened = false; // đã từng mở thành công: lần mở sau là "kết nối lại" → tải lại REST
    let attempt = 0;
    let hiddenTimer: number | undefined;
    let limitedTimer: number | undefined;
    let disposed = false;

    const connect = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      setStatus(opened ? "reconnecting" : "connecting");
      void fetchEventSource(`${API_BASE}${path}`, {
        signal: current.signal,
        openWhenHidden: true, // việc đóng khi ẩn do hook tự quản lý (5 phút), không đóng ngay như mặc định
        // Mặc định tiếng Việt (Admin); trang công khai ghi đè bằng ngôn ngữ đang chọn qua `headers`
        headers: { Accept: "text/event-stream", "Accept-Language": ADMIN_LANG, ...handlers.current.headers?.() },
        async onopen(res) {
          if (res.ok && res.headers.get("content-type")?.startsWith("text/event-stream")) {
            attempt = 0;
            setStatus("open");
            if (opened) handlers.current.onResync();
            opened = true;
            return;
          }
          if (res.status === 429) {
            setStatus("limited");
            limitedTimer = window.setTimeout(connect, limitedRetryMs);
            throw new StopError("SSE_LIMIT");
          }
          if (res.status === 401 || res.status === 403) {
            setStatus("closed");
            handlers.current.onAuthError?.(res.status);
            throw new StopError(`HTTP ${res.status}`);
          }
          if (res.status >= 400 && res.status < 500) {
            setStatus("closed");
            throw new StopError(`HTTP ${res.status}`);
          }
          throw new RetryError(`HTTP ${res.status}`); // 5xx: thử lại
        },
        onmessage(msg: EventSourceMessage) {
          if (msg.event === "ready" || msg.event === "") return;
          if (msg.event === "resync") {
            handlers.current.onResync();
            return;
          }
          let data: unknown = null;
          try {
            data = msg.data ? JSON.parse(msg.data) : null;
          } catch {
            return; // dữ liệu hỏng: bỏ qua sự kiện này
          }
          handlers.current.onEvent(msg.event, data);
        },
        onclose() {
          throw new RetryError("closed"); // server đóng (vd auth_end, khởi động lại): để onerror quyết định
        },
        onerror(err) {
          if (err instanceof StopError || current.signal.aborted) throw err;
          attempt += 1;
          setStatus("reconnecting");
          return backoffMs(attempt);
        },
      }).catch(() => {
        // StopError hoặc bị hủy: đã cập nhật trạng thái ở trên
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenTimer = window.setTimeout(() => {
          controller?.abort();
          controller = null;
          window.clearTimeout(limitedTimer);
          setStatus("paused");
        }, hiddenCloseMs);
        return;
      }
      window.clearTimeout(hiddenTimer);
      if (controller === null && !disposed) {
        opened = true; // mở lại sau khi tạm đóng: dữ liệu có thể đã cũ
        connect();
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(hiddenTimer);
      window.clearTimeout(limitedTimer);
      controller?.abort();
    };
  }, [path, hiddenCloseMs, limitedRetryMs, restartKey]);

  return status;
}
