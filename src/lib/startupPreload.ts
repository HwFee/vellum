import { invoke } from "@tauri-apps/api/core";
import type { LoadedDocument } from "../types";

export type StartupDocumentOutcome =
  | { status: "loaded"; document: LoadedDocument }
  | { status: "error"; path: string; message: string };

let startupPromise: Promise<StartupDocumentOutcome | null> | null = null;

/**
 * Starts fetching the CLI-preloaded document immediately at entry module load,
 * running in parallel with React mount and MarkdownDocument chunk preload.
 */
export function startStartupDocumentPreload(): void {
  if (startupPromise !== null) return;
  try {
    startupPromise = Promise.resolve(
      invoke<StartupDocumentOutcome | null>("take_startup_document")
    )
      .then((outcome) => outcome ?? null)
      .catch(() => null);
  } catch {
    startupPromise = null;
  }
}

/**
 * Consumes the in-flight startup preload promise once.
 * Returns null if startStartupDocumentPreload was never called (e.g. direct <App /> tests).
 */
export function consumeStartupDocumentPreload(): Promise<StartupDocumentOutcome | null> | null {
  const pending = startupPromise;
  startupPromise = null;
  return pending;
}

export function __resetStartupPreloadForTest(): void {
  startupPromise = null;
}
