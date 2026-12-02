// npm exec vitest bench -- --run scripts/bench-markdown-search.bench.tsx
// Measures an already mounted document when its search query changes; no layout/paint timing.
import { render, cleanup } from "@testing-library/react";
import { bench, describe, vi } from "vitest";
import { MarkdownDocument } from "../src/components/MarkdownDocument";
import { extractOutline } from "../src/lib/outline";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("文内搜索：同一文档连续改词（jsdom，无布局与绘制）", () => {
  for (const count of [250, 1000]) {
    const markdown = Array.from({ length: count }, (_, index) =>
      `## Section ${index}\n\n素笺性能测量：**中文正文** mixed Markdown with alpha and beta words.\n\n`
    ).join("");
    const headings = extractOutline(markdown);
    let view: ReturnType<typeof render>;
    let turn = 0;
    bench(`${count} 段 / ${markdown.length} UTF-16 单元`, () => {
      view.rerender(<MarkdownDocument markdown={markdown} headings={headings}
        searchQuery={++turn % 2 ? "alpha" : "beta"} />);
    }, {
      iterations: 9, warmupIterations: 2, time: 0, warmupTime: 0,
      setup: () => {
        view = render(<MarkdownDocument markdown={markdown} headings={headings} />);
      },
      teardown: cleanup,
    });
  }
});
