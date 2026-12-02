import { Store } from "@tauri-apps/plugin-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetSettingsStoreForTest,
  invalidateSettingsCache,
  readSetting,
} from "./settings";

vi.mock("@tauri-apps/plugin-store", () => ({
  Store: {
    load: vi.fn(),
  },
}));

beforeEach(() => {
  vi.mocked(Store.load).mockReset();
  __resetSettingsStoreForTest();
});

describe("settings readSetting", () => {
  it("batches multiple key reads into a single store.entries() IPC and refreshes after invalidation", async () => {
    const entriesMock = vi
      .fn()
      .mockResolvedValueOnce([
        ["theme", "dark"],
        ["outlineWidth", 260],
      ])
      .mockResolvedValueOnce([
        ["theme", "light"],
        ["outlineWidth", 260],
      ]);
    const getMock = vi.fn();
    vi.mocked(Store.load).mockResolvedValue({
      entries: entriesMock,
      get: getMock,
    } as unknown as Store);

    expect(await readSetting<string>("theme")).toBe("dark");
    expect(await readSetting<number>("outlineWidth")).toBe(260);
    expect(await readSetting<string>("missing")).toBeUndefined();
    expect(entriesMock).toHaveBeenCalledTimes(1);
    expect(getMock).not.toHaveBeenCalled();

    invalidateSettingsCache();
    expect(await readSetting<string>("theme")).toBe("light");
    expect(entriesMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to store.get when entries() is unavailable", async () => {
    const getMock = vi.fn().mockResolvedValueOnce("traditional");
    vi.mocked(Store.load).mockResolvedValue({
      get: getMock,
    } as unknown as Store);

    expect(await readSetting<string>("headingScript")).toBe("traditional");
    expect(getMock).toHaveBeenCalledWith("headingScript");
  });
});
