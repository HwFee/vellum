import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { loadMarkdownDocument, PreloadedMarkdownDocument } from "./markdownModule";

vi.mock("../components/MarkdownDocument", () => ({
  default: ({ markdown }: { markdown: string }) => <article><iframe title="widget" /><p>{markdown}</p></article>,
}));

it("uses a pending engine once, then mounts preloaded engines synchronously without remounting children", async () => {
  const view = render(<Suspense fallback={<span>loading engine</span>}>
    <PreloadedMarkdownDocument markdown="first" />
  </Suspense>);
  await act(async () => { await loadMarkdownDocument(); });
  expect(screen.getByText("first")).toBeInTheDocument();
  const firstFrame = screen.getByTitle("widget");
  view.rerender(<Suspense fallback={<span>loading engine</span>}>
    <PreloadedMarkdownDocument markdown="second" />
  </Suspense>);
  expect(screen.getByText("second")).toBeInTheDocument();
  expect(screen.getByTitle("widget")).toBe(firstFrame);
  view.unmount();

  const ready = render(<PreloadedMarkdownDocument markdown="already loaded" />);
  // No await or Suspense boundary: a preloaded renderer commits in this render.
  expect(screen.getByText("already loaded")).toBeInTheDocument();
  const readyFrame = screen.getByTitle("widget");
  ready.rerender(<PreloadedMarkdownDocument markdown="updated" />);
  expect(screen.getByTitle("widget")).toBe(readyFrame);
});
