import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetStartupPreloadForTest,
  consumeStartupDocumentPreload,
  startStartupDocumentPreload,
} from "./startupPreload";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  __resetStartupPreloadForTest();
});

describe("startupPreload", () => {
  it("returns null before startStartupDocumentPreload is called", () => {
    expect(consumeStartupDocumentPreload()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("invokes take_startup_document once and consumes the promise once", async () => {
    const outcome = {
      status: "loaded" as const,
      document: {
        path: "C:/notes/a.md",
        fileName: "a.md",
        parentPath: "C:/notes",
        markdown: "# A",
        wikilinks: {},
      },
    };
    vi.mocked(invoke).mockResolvedValueOnce(outcome);

    startStartupDocumentPreload();
    startStartupDocumentPreload();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("take_startup_document");

    const promise = consumeStartupDocumentPreload();
    expect(promise).not.toBeNull();
    expect(consumeStartupDocumentPreload()).toBeNull();
    await expect(promise).resolves.toEqual(outcome);
  });

  it("degrades invoke failures to null so fallback startup proceeds", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("ipc down"));

    startStartupDocumentPreload();
    const promise = consumeStartupDocumentPreload();
    await expect(promise).resolves.toBeNull();
  });
});
