import { createElement, lazy, useState, type ComponentProps } from "react";

type DocumentModule = typeof import("../components/MarkdownDocument");
type DocumentProps = ComponentProps<DocumentModule["default"]>;
let loaded: DocumentModule | undefined;
let pending: Promise<DocumentModule> | undefined;

/** Shared import lets startup fetch/evaluate the reader while platform IPC is pending. */
export function loadMarkdownDocument() {
  return pending ??= import("../components/MarkdownDocument").then((module) => {
    loaded = module;
    return module;
  }).catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
}

const LazyDocument = lazy(loadMarkdownDocument);

/** Avoid a lazy/Suspense round trip when startup IPC finishes after the preload.
 * Pin the renderer for this mount: later prop updates never swap component types or iframes.
 */
export function PreloadedMarkdownDocument(props: DocumentProps) {
  const [Renderer] = useState(() => loaded?.default ?? LazyDocument);
  return createElement(Renderer, props);
}
