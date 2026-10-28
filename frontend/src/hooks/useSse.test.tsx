import { act, render, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeSseServer, flush } from "@/test/sse";
import { backoffMs, type SseOptions, useSse } from "./useSse";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(options: Partial<SseOptions> = {}) {
  const onEvent = vi.fn();
  const onResync = vi.fn();
  const onAuthError = vi.fn();
  const hook = renderHook((props: Partial<SseOptions>) => useSse({ path: "/stream/public", onEvent, onResync, onAuthError, ...props }), {
    initialProps: options,
  });
  return { ...hook, onEvent, onResync, onAuthError };
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("useSse", () => {
  it("mở kết nối, chuyển sự kiện (bỏ ready), gửi Accept-Language", async () => {
    const server = fakeSseServer();
    const { result, onEvent } = setup();
    await waitFor(() => expect(result.current).toBe("open"));
    expect(server.streams[0].url).toBe("/api/v1/stream/public");
    expect((server.streams[0].init.headers as Record<string, string>)["Accept-Language"]).toBe("vi");
    server.streams[0].push("ready");
    server.streams[0].push("hourly", { type: "hourly", station_id: "ST001", aqi: 80 });
    await waitFor(() => expect(onEvent).toHaveBeenCalledTimes(1));
    expect(onEvent).toHaveBeenCalledWith("hourly", { type: "hourly", station_id: "ST001", aqi: 80 });
  });

  it("resync → yêu cầu tải lại REST", async () => {
    const server = fakeSseServer();
    const { result, onResync, onEvent } = setup();
    await waitFor(() => expect(result.current).toBe("open"));
    server.streams[0].push("resync", { type: "resync" });
    await waitFor(() => expect(onResync).toHaveBeenCalledTimes(1));
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("server đóng → nối lại theo backoff, mở lại thì tải lại REST", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5); // không nhiễu: chờ đúng 1 giây
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeSseServer();
    const { result, onResync } = setup();
    await waitFor(() => expect(result.current).toBe("open"));
    act(() => server.streams[0].close());
    await waitFor(() => expect(result.current).toBe("reconnecting"));
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    expect(onResync).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await waitFor(() => expect(result.current).toBe("open"));
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    expect(onResync).toHaveBeenCalledTimes(1);
  });

  it("429 → limited, không thử lại liên tục; thử mở lại sau limitedRetryMs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeSseServer((n) => (n === 1 ? 429 : 200));
    const { result } = setup({ limitedRetryMs: 60_000 });
    await waitFor(() => expect(result.current).toBe("limited"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(result.current).toBe("open"));
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("401 → đóng, báo lỗi xác thực, không thử lại", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeSseServer(() => 401);
    const { result, onAuthError } = setup();
    await waitFor(() => expect(result.current).toBe("closed"));
    expect(onAuthError).toHaveBeenCalledWith(401);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("đổi path hoặc unmount → hủy kết nối cũ; chỉ một kết nối sống", async () => {
    const server = fakeSseServer();
    const { result, rerender, unmount } = setup();
    await waitFor(() => expect(result.current).toBe("open"));
    rerender({ path: "/stream/public?station_id=ST002" });
    await waitFor(() => expect(server.streams).toHaveLength(2));
    expect(server.streams[0].init.signal?.aborted).toBe(true);
    expect(server.live().map((s) => s.url)).toEqual(["/api/v1/stream/public?station_id=ST002"]);
    unmount();
    expect(server.live()).toHaveLength(0);
  });

  it("path null → không mở", async () => {
    const server = fakeSseServer();
    const { result } = setup({ path: null });
    await flush();
    expect(result.current).toBe("closed");
    expect(server.fetchMock).not.toHaveBeenCalled();
  });

  it("StrictMode chạy effect hai lần vẫn chỉ còn một kết nối", async () => {
    const server = fakeSseServer();
    function Probe() {
      useSse({ path: "/stream/public", onEvent: () => {}, onResync: () => {} });
      return null;
    }
    render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    );
    await waitFor(() => expect(server.fetchMock).toHaveBeenCalled());
    await flush();
    expect(server.live()).toHaveLength(1);
  });

  it("tab ẩn quá 5 phút → tạm dừng; hiện lại → mở lại và tải lại REST; ẩn ngắn không đóng", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeSseServer();
    const { result, onResync } = setup();
    await waitFor(() => expect(result.current).toBe("open"));
    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    act(() => setVisibility("visible"));
    expect(server.live()).toHaveLength(1); // ẩn 4 phút: giữ nguyên kết nối
    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(result.current).toBe("paused");
    expect(server.live()).toHaveLength(0);
    act(() => setVisibility("visible"));
    await waitFor(() => expect(result.current).toBe("open"));
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    expect(onResync).toHaveBeenCalledTimes(1);
  });
});

describe("backoffMs", () => {
  it("tăng gấp đôi từ 1 giây, tối đa 30 giây, nhiễu ±20 %", () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 6, 10].map((n) => backoffMs(n, mid))).toEqual([1000, 2000, 4000, 30000, 30000]);
    expect(backoffMs(1, () => 0)).toBe(800);
    expect(backoffMs(1, () => 1)).toBe(1200);
  });
});
