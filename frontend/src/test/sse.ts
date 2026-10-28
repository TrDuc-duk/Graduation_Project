// Máy chủ SSE giả cho test: mỗi lần `fetch` trả một Response có body là luồng đọc được do test điều khiển.
import { vi } from "vitest";

export interface FakeStream {
  url: string;
  init: RequestInit;
  push: (event: string, data?: unknown) => void;
  close: () => void;
}

/** Thay `fetch` toàn cục; `responder` quyết định mã HTTP cho từng lần gọi (mặc định 200 text/event-stream). */
export function fakeSseServer(responder: (n: number) => number = () => 200) {
  const streams: FakeStream[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const status = responder(streams.length + 1);
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
    const enc = new TextEncoder();
    const stream: FakeStream = {
      url,
      init,
      push: (event, data = {}) => ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
      close: () => ctrl.close(),
    };
    streams.push(stream);
    init.signal?.addEventListener("abort", () => {
      try {
        ctrl.error(new DOMException("aborted", "AbortError"));
      } catch {
        // luồng đã đóng
      }
    });
    const type = status === 200 ? "text/event-stream" : "application/json";
    return new Response(status === 200 ? body : JSON.stringify({ error: { code: "X", message: "x" } }), {
      status,
      headers: { "content-type": type },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const live = () => streams.filter((s) => !s.init.signal?.aborted);
  return { fetchMock, streams, live };
}

/** Chờ các promise/microtask đang treo chạy xong (đọc luồng là bất đồng bộ). */
export async function flush(times = 5) {
  for (let i = 0; i < times; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}
