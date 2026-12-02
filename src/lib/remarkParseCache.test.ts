import { describe, expect, it, vi } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { REMARK_PLUGINS } from "./remarkPlugins";
import { createRemarkParseCache } from "./remarkParseCache";

describe("remark parse cache", () => {
  it("does not retain syntax snapshots for files over the cache budget", () => {
    const parse = vi.fn(() => ({ type: "root" as const, children: [] }));
    const processor = unified().use(function () { this.parser = parse; })
      .use(createRemarkParseCache());
    const large = "x".repeat(1024 * 1024 + 1);
    processor.parse(large);
    processor.parse(large);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("parses once across processors and isolates downstream mutations", () => {
    const cache = createRemarkParseCache();
    const parsed = vi.fn();
    const processor = () => unified().use(remarkParse).use(REMARK_PLUGINS).use(function () {
      const parse = this.parser!;
      this.parser = (source, file) => {
        parsed(source);
        return parse(source, file);
      };
    }).use(cache);
    const source = "---\ntitle: 原文\n---\n\n# 标题\n\n- [ ] task\n\n价格 $5 和 $10；公式 $x$.\n";
    const first = processor().parse(source);
    const pristine = structuredClone(first);
    first.children.splice(0);
    const second = processor().parse(source);
    expect(second).toEqual(pristine);
    expect(parsed).toHaveBeenCalledTimes(1);
    second.children.splice(0);
    expect(processor().parse(source)).toEqual(pristine);
    expect(parsed).toHaveBeenCalledTimes(1);
    expect(pristine.position?.end.offset).toBe(source.length);
  });

  it("replaces its single entry on source changes and does not share documents", () => {
    const parsed = vi.fn();
    const cache = createRemarkParseCache();
    const processor = (plugin = cache) => unified().use(remarkParse).use(function () {
      const parse = this.parser!;
      this.parser = (source, file) => {
        parsed(source);
        return parse(source, file);
      };
    }).use(plugin);
    processor().parse("first");
    processor().parse("second");
    processor().parse("first");
    expect(parsed).toHaveBeenCalledTimes(3);
    processor(createRemarkParseCache()).parse("first");
    expect(parsed).toHaveBeenCalledTimes(4);
  });
});
