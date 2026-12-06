import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useMdlog } from "./useMdlog";
import type { AppRuntime } from "./useAppRuntime";
import type { MdlogState } from "../lib/mdlogState";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

function createMinimalRuntime(currentPath: string): AppRuntime {
  return {
    doc: {
      currentPathRef: { current: currentPath },
      editorRef: { current: null },
    },
    mdlog: {
      isMdlogActiveRef: { current: false },
      prevIsMdlogActiveRef: { current: false },
      activeMdlogPathRef: { current: null },
      recheckTimerRef: { current: null },
    },
  } as unknown as AppRuntime;
}

describe("useMdlog", () => {
  let stateChangedCallback: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    stateChangedCallback = undefined;
    vi.mocked(listen).mockImplementation(async (eventName, cb) => {
      if (eventName === "mdlog-state-changed") {
        stateChangedCallback = cb as () => void;
      }
      return () => {};
    });
  });

  it("normalizes undefined from read_mdlog_state and applyLoadedState to null", async () => {
    const rt = createMinimalRuntime("C:/notes/log.md");
    const persistCurrentScroll = vi.fn();
    vi.mocked(invoke).mockResolvedValue(undefined as unknown as MdlogState | null);

    const { result } = renderHook(() => useMdlog(rt, { persistCurrentScroll }));

    // Flush listen registration
    await act(async () => {});

    // Event resolves undefined -> must normalize to null (not undefined !== null -> active)
    await act(async () => {
      stateChangedCallback?.();
    });
    expect(result.current.mdlogState).toBeNull();
    expect(result.current.isMdlogActive).toBe(false);

    // Direct applyLoadedState(undefined) -> must also normalize to null
    act(() => {
      result.current.applyLoadedState(undefined as unknown as MdlogState | null, "C:/notes/log.md");
    });
    expect(result.current.mdlogState).toBeNull();
    expect(result.current.isMdlogActive).toBe(false);

    // Active state followed by expired recheck returning undefined -> normalizes back to null
    vi.useFakeTimers();
    try {
      act(() => {
        const now = Date.now();
        result.current.applyLoadedState(
          { lastWriteAt: now, heartbeatAt: now, expiresAt: now + 1000 },
          "C:/notes/log.md"
        );
      });
      expect(result.current.isMdlogActive).toBe(true);

      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      expect(result.current.mdlogState).toBeNull();
      expect(result.current.isMdlogActive).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
