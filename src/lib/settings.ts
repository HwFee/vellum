import { Store } from "@tauri-apps/plugin-store";

const STORE_PATH = "settings.json";

let storePromise: Promise<Store> | null = null;
let entriesPromise: Promise<Map<string, unknown>> | null = null;

/**
 * 共享的 settings.json Store 单例。
 * recentFiles、outlineOpen、阅读设置等设置项都存于同一个 settings.json，
 * 复用同一个 Store 实例可避免各模块分别 Store.load 产生的冗余 IPC 往返。
 * 加载失败时不缓存，让下次调用可以重试。
 */
export function getSettingsStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = Store.load(STORE_PATH).catch((error) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
}

/**
 * 从 settings.json 读取单个 key：运行时通过单次 `store.entries()` 批量拉取并缓存，
 * 将启动期 10+ 次 `plugin:store|get` IPC 合并为 1 次；测试桩未提供 `entries` 时退回 `store.get`。
 */
export async function readSetting<T>(key: string): Promise<T | undefined> {
  const store = await getSettingsStore();
  if (typeof (store as { entries?: unknown }).entries === "function") {
    if (!entriesPromise) {
      entriesPromise = store
        .entries<unknown>()
        .then((pairs) => new Map(pairs))
        .catch((error) => {
          entriesPromise = null;
          throw error;
        });
    }
    const map = await entriesPromise;
    return map.get(key) as T | undefined;
  }
  return store.get<T>(key);
}

/** 写入或删除 settings.json 后失效内存快照，保证后续读取拿到最新值。 */
export function invalidateSettingsCache(): void {
  entriesPromise = null;
}

/** 仅测试用：重置缓存的 Store 实例，让每个用例能独立 mock Store.load */
export function __resetSettingsStoreForTest(): void {
  storePromise = null;
  entriesPromise = null;
}
