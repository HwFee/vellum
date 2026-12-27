import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { MarkdownDocument } from "../components/MarkdownDocument";
import { buildEditUnits, PARSE_OPTIONS, spliceUnit } from "./editUnits";
import { REMARK_PLUGINS } from "./remarkPlugins";

const FIXTURE_DIR = path.resolve(__dirname, "../../samples/math-edge-cases");

const EXPECTED_FILES = [
  "01-display-math-fences.md",
  "02-inline-vs-display-and-currency.md",
  "03-containers-blockquote-list-table.md",
  "04-cjk-emphasis-html-and-code.md",
  "05-exam-paper-stress.md",
  "06-crlf-and-tricky-escapes.md",
] as const;

function readFixture(name: string): string {
  return readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

function parseWithEditUnits(markdown: string): Root {
  return fromMarkdown(markdown, PARSE_OPTIONS) as Root;
}

function parseWithRemark(markdown: string): Root {
  const processor = unified().use(remarkParse).use(REMARK_PLUGINS);
  const tree = processor.parse(markdown);
  return processor.runSync(tree, markdown) as Root;
}

describe("math edge-case sample documents", () => {
  it("contains all 6 fixture files and keeps 06 as genuine CRLF", () => {
    const files = readdirSync(FIXTURE_DIR)
      .filter((f) => f.endsWith(".md"))
      .sort();
    expect(files).toEqual([...EXPECTED_FILES]);
    expect(readFixture("06-crlf-and-tricky-escapes.md")).toContain("\r\n");
    expect(
      readFixture("06-crlf-and-tricky-escapes.md").replace(/\r\n/g, ""),
    ).not.toContain("\n");
  });

  it.each(EXPECTED_FILES)(
    "%s keeps parser parity, editUnit alignment, and renders without KaTeX errors",
    (fileName) => {
      const markdown = readFixture(fileName);

      // 1. PARSE_OPTIONS (editUnits) vs REMARK_PLUGINS (MarkdownDocument) parity
      const editTree = parseWithEditUnits(markdown);
      const remarkTree = parseWithRemark(markdown);
      expect(
        editTree.children.map((n) => [
          n.type,
          n.position?.start.offset,
          n.position?.end.offset,
        ]),
      ).toEqual(
        remarkTree.children.map((n) => [
          n.type,
          n.position?.start.offset,
          n.position?.end.offset,
        ]),
      );

      // 2. editUnits non-overlapping offsets and lossless spliceUnit round-trip
      const units = buildEditUnits(markdown);
      expect(units.length).toBeGreaterThan(0);
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        expect(u.start).toBeGreaterThanOrEqual(0);
        expect(u.end).toBeGreaterThanOrEqual(u.start);
        expect(u.end).toBeLessThanOrEqual(markdown.length);
        if (i > 0) {
          expect(u.start).toBeGreaterThanOrEqual(units[i - 1].end);
        }
        if (u.editable) {
          expect(spliceUnit(markdown, u, markdown.slice(u.start, u.end))).toBe(
            markdown,
          );
        }
      }

      // 3. Reading mode render: zero KaTeX errors, formulas present
      const readView = render(<MarkdownDocument markdown={markdown} />);
      expect(
        readView.container.querySelectorAll(".katex-error"),
      ).toHaveLength(0);
      expect(readView.container.querySelectorAll(".katex").length).toBeGreaterThan(0);

      // 4. Editable mode render: zero KaTeX errors, valid data-vellum-unit markers;
      //    .vellum-unit-wrap only wraps <pre> (display math / fenced code blocks).
      const editView = render(<MarkdownDocument markdown={markdown} editable />);
      expect(
        editView.container.querySelectorAll(".katex-error"),
      ).toHaveLength(0);
      const markedNodes = Array.from(
        editView.container.querySelectorAll("[data-vellum-unit]"),
      );
      expect(markedNodes.length).toBeGreaterThan(0);
      for (const el of markedNodes) {
        const idx = Number(el.getAttribute("data-vellum-unit"));
        expect(Number.isInteger(idx)).toBe(true);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(units.length);
      }

      const expectedPreUnits = units.filter(
        (u) => u.kind === "math" || u.kind === "code",
      );
      const wrappers = Array.from(
        editView.container.querySelectorAll(".vellum-unit-wrap"),
      );
      if (expectedPreUnits.length === 0) {
        expect(wrappers).toHaveLength(0);
      } else {
        expect(wrappers.length).toBeGreaterThan(0);
        let prevIdx = -1;
        for (const w of wrappers) {
          const idx = Number(w.getAttribute("data-vellum-unit"));
          expect(Number.isInteger(idx)).toBe(true);
          expect(idx).toBeGreaterThan(prevIdx);
          expect(idx).toBeLessThan(units.length);
          prevIdx = idx;
        }
      }
    },
  );

  it("01: renders multiple display blocks and preserves following headings/lists", () => {
    const md = readFixture("01-display-math-fences.md");
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelectorAll(".katex-display").length).toBeGreaterThanOrEqual(11);
    const headings = Array.from(container.querySelectorAll("h2, h3")).map((h) =>
      h.textContent?.trim(),
    );
    expect(headings).toContain("紧跟在行尾闭合后面的标题");
    expect(container.querySelectorAll("ul li").length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain("后续紧接的段落");
  });

  it("02: keeps currency literal and falls back safely on malformed fences", () => {
    const md = readFixture("02-inline-vs-display-and-currency.md");
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelectorAll(".katex-display")).toHaveLength(0);
    expect(container.textContent).toContain("价格在 $5 和 $10 之间");
    expect(container.textContent).toContain("$$5 and $$10");
    const headings = Array.from(container.querySelectorAll("h2")).map((h) =>
      h.textContent?.trim(),
    );
    expect(headings).toContain("6. 恢复正常的后续章节");
  });

  it("03: renders display math in blockquote/callout/list and keeps table norm intact", () => {
    const md = readFixture("03-containers-blockquote-list-table.md");
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelectorAll("blockquote .katex-display").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll("li .katex-display").length).toBeGreaterThanOrEqual(2);
    const rows = Array.from(container.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.querySelectorAll("td")).toHaveLength(4);
      expect(row.querySelector(".katex")).toBeInTheDocument();
    }
    expect(container.textContent).toContain("不在引用块内的普通段落。");
  });

  it("04: wraps math in CJK emphasis, coexists with inline HTML, and isolates code", () => {
    const md = readFixture("04-cjk-emphasis-html-and-code.md");
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelector("strong .katex")).toBeInTheDocument();
    expect(container.querySelector("del .katex")).toBeInTheDocument();
    expect(container.querySelector("kbd")).toBeInTheDocument();
    expect(container.querySelector("small")).toBeInTheDocument();
    expect(container.querySelector("sup")).toBeInTheDocument();
    expect(container.querySelectorAll("pre .katex")).toHaveLength(0);
    expect(container.querySelectorAll("code .katex")).toHaveLength(0);
    expect(container.querySelector("pre")?.textContent).toContain("$$\\min z = c^T x$$");
  });

  it("05: renders exam stress fixture cleanly with headings, tables, and display blocks", () => {
    const md = readFixture("05-exam-paper-stress.md");
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelectorAll("h2").length).toBeGreaterThanOrEqual(3);
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelectorAll(".katex-display").length).toBeGreaterThanOrEqual(6);
  });

  it("06: handles CRLF escaped \\$ opening line and mismatched $$$ continuation", () => {
    const md = readFixture("06-crlf-and-tricky-escapes.md");
    const units = buildEditUnits(md);
    const mathUnits = units.filter((u) => u.kind === "math");
    expect(mathUnits.length).toBeGreaterThanOrEqual(5);
    const { container } = render(<MarkdownDocument markdown={md} />);
    expect(container.querySelectorAll(".katex-display").length).toBeGreaterThanOrEqual(5);
    expect(container.textContent).toContain("末尾列表项确认前序所有 CRLF 公式块均正确闭合。");
  });
});
