import { describe, expect, it } from "vitest";
import { buildOutlineTree, extractOutline, matchHeadingByFragment, slugify } from "./outline";

describe("extractOutline", () => {
  it("extracts h1, h2, h3 in order", () => {
    const markdown = `# Title\n## Section A\n### Subsection\n`;
    expect(extractOutline(markdown)).toEqual([
      { id: "title", level: 1, text: "Title" },
      { id: "section-a", level: 2, text: "Section A" },
      { id: "subsection", level: 3, text: "Subsection" },
    ]);
  });

  it("stops at h6: seven hashes are a paragraph, not a heading", () => {
    expect(extractOutline("####### Not a heading\n")).toEqual([]);
  });

  it("extracts h4–h6 nested under h1–h3 in a mixed long document", () => {
    const markdown = [
      "# 第一章",
      "## 第一节",
      "### 小节",
      "#### 细节",
      "##### 更细",
      "###### 最细",
      "## 第二节",
      "#### 第二节的细节",
      "",
    ].join("\n");

    const outline = extractOutline(markdown);
    expect(outline.map((h) => [h.level, h.text])).toEqual([
      [1, "第一章"],
      [2, "第一节"],
      [3, "小节"],
      [4, "细节"],
      [5, "更细"],
      [6, "最细"],
      [2, "第二节"],
      [4, "第二节的细节"],
    ]);

    // 嵌套逻辑与 h1–h3 同一套：h4–h6 挂到最近的上级标题下，同级/更高级另起一枝
    expect(buildOutlineTree(outline)).toEqual([
      {
        id: "第一章", level: 1, text: "第一章",
        children: [
          {
            id: "第一节", level: 2, text: "第一节",
            children: [
              {
                id: "小节", level: 3, text: "小节",
                children: [
                  {
                    id: "细节", level: 4, text: "细节",
                    children: [
                      {
                        id: "更细", level: 5, text: "更细",
                        children: [{ id: "最细", level: 6, text: "最细", children: [] }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            id: "第二节", level: 2, text: "第二节",
            children: [{ id: "第二节的细节", level: 4, text: "第二节的细节", children: [] }],
          },
        ],
      },
    ]);
  });

  it("extracts h4, h5, h6", () => {
    const markdown = `#### H4\n##### H5\n###### H6\n`;
    expect(extractOutline(markdown)).toEqual([
      { id: "h4", level: 4, text: "H4" },
      { id: "h5", level: 5, text: "H5" },
      { id: "h6", level: 6, text: "H6" },
    ]);
  });

  it("deduplicates ids", () => {
    const markdown = `# Title\n## Title\n### Title\n`;
    const outline = extractOutline(markdown);
    expect(outline.map((h) => h.id)).toEqual(["title", "title-1", "title-2"]);
  });

  it("preserves suffix collisions with headings that already end in a number", () => {
    expect(extractOutline("# A\n# A-1\n# A\n# A\n# A-2\n# A\n").map((h) => h.id))
      .toEqual(["a", "a-1", "a-2", "a-3", "a-2-1", "a-4"]);
  });

  it("handles Chinese headings", () => {
    const markdown = `# 第一章\n## 第一节\n`;
    expect(extractOutline(markdown)).toEqual([
      { id: "第一章", level: 1, text: "第一章" },
      { id: "第一节", level: 2, text: "第一节" },
    ]);
  });

  it("handles empty heading text", () => {
    const markdown = `## \n`;
    expect(extractOutline(markdown)).toEqual([{ id: "heading", level: 2, text: "" }]);
  });

  it("returns empty array when no headings exist", () => {
    expect(extractOutline("Just some text.")).toEqual([]);
  });

  it("ignores headings inside fenced code blocks", () => {
    const markdown = [
      "# Title",
      "",
      "```ts",
      "## Should ignore",
      "### Also ignore",
      "```",
      "",
      "## Section",
    ].join("\n");
    expect(extractOutline(markdown)).toEqual([
      { id: "title", level: 1, text: "Title" },
      { id: "section", level: 2, text: "Section" },
    ]);
  });

  it("ignores headings inside four-space-indented code blocks", () => {
    const markdown = [
      "    # Should ignore",
      "    ## Also ignore",
      "",
      "# Real",
    ].join("\n");
    expect(extractOutline(markdown)).toEqual([{ id: "real", level: 1, text: "Real" }]);
  });

  it("ignores headings inside fenced code blocks with info strings", () => {
    const markdown = [
      "```python { lineNumbers: true }",
      "# Should ignore",
      "```",
      "",
      "# Real",
    ].join("\n");
    expect(extractOutline(markdown)).toEqual([{ id: "real", level: 1, text: "Real" }]);
  });

  it("strips inline formatting to match rendered heading text", () => {
    const markdown = "# **Same**\n## A _B_ **C**\n### `Code`\n";
    expect(extractOutline(markdown)).toEqual([
      { id: "same", level: 1, text: "Same" },
      { id: "a-b-c", level: 2, text: "A B C" },
      { id: "code", level: 3, text: "Code" },
    ]);
  });

  it("deduplicates formatted duplicate headings", () => {
    const markdown = "# **Same**\n# **Same**\n";
    const outline = extractOutline(markdown);
    expect(outline.map((h) => h.id)).toEqual(["same", "same-1"]);
    expect(outline.map((h) => h.text)).toEqual(["Same", "Same"]);
  });

  it("ignores Setext-style headings", () => {
    const markdown = "Heading\n=======\n\nAnother\n-------\n";
    expect(extractOutline(markdown)).toEqual([]);
  });

  it("strips closing ATX hashes", () => {
    expect(extractOutline("# Title ###")).toEqual([
      { id: "title", level: 1, text: "Title" },
    ]);
  });

  it("decodes HTML entities in heading text", () => {
    expect(extractOutline("# A \u0026amp; B")).toEqual([
      { id: "a-b", level: 1, text: "A \u0026 B" },
    ]);
  });

  it("decodes named entities outside the current subset", () => {
    expect(extractOutline("# A \u0026eacute; B")).toEqual([
      { id: "a-é-b", level: 1, text: "A é B" },
    ]);
  });

  it("does not throw on invalid numeric entities", () => {
    expect(extractOutline("# A \u0026#xFFFFFFFFFF; B")).toEqual([
      { id: "a-xffffffffff-b", level: 1, text: "A \u0026#xFFFFFFFFFF; B" },
    ]);
  });

  it("does not throw on out-of-range numeric entities", () => {
    expect(extractOutline("# A \u0026#9999999; B")).toEqual([
      { id: "a-b", level: 1, text: "A \uFFFD B" },
    ]);
  });

  it("strips strikethrough formatting to match rendered text", () => {
    expect(extractOutline("# ~~Removed~~")).toEqual([
      { id: "removed", level: 1, text: "Removed" },
    ]);
  });

  it("extracts alt text from image headings", () => {
    expect(extractOutline("# ![Diagram](image.png)")).toEqual([
      { id: "diagram", level: 1, text: "Diagram" },
    ]);
  });

  it("unescapes markdown escape sequences", () => {
    expect(extractOutline("# A\\-B")).toEqual([
      { id: "a-b", level: 1, text: "A-B" },
    ]);
  });

  it("deduplicates headings with the same visible semantics", () => {
    const outline = extractOutline("# **Same**\n# Same\n# Same ###");
    expect(outline.map((h) => h.id)).toEqual(["same", "same-1", "same-2"]);
    expect(outline.map((h) => h.text)).toEqual(["Same", "Same", "Same"]);
  });

  it("extracts inline math segments preserving raw LaTeX escapes like \\|", () => {
    const outline = extractOutline("### (1) 求 $\\|A\\|_1$\n");
    expect(outline).toEqual([
      {
        id: "1-求-a1",
        level: 3,
        text: "(1) 求 $\\|A\\|_1$",
        segments: [
          { type: "text", value: "(1) 求 " },
          { type: "math", value: "\\|A\\|_1" },
        ],
      },
    ]);
  });

  it("keeps currency-style dollar signs as plain text without segments", () => {
    const outline = extractOutline("### 价格在 $5 和 $10 之间\n");
    expect(outline).toHaveLength(1);
    expect(outline[0].text).toBe("价格在 $5 和 $10 之间");
    expect(outline[0].segments).toBeUndefined();
  });

  it("splits multiple inline math expressions into alternating text/math segments", () => {
    const outline = extractOutline("### 设 $A=LU$，$L$ 为单位下三角阵\n");
    expect(outline).toHaveLength(1);
    expect(outline[0].segments).toEqual([
      { type: "text", value: "设 " },
      { type: "math", value: "A=LU" },
      { type: "text", value: "，" },
      { type: "math", value: "L" },
      { type: "text", value: " 为单位下三角阵" },
    ]);
  });
});

describe("slugify", () => {
  it("converts spaces to hyphens and lowercases", () => {
    expect(slugify("Hello World")).toBe("hello-world");
  });

  it("keeps Chinese characters", () => {
    expect(slugify("第一章")).toBe("第一章");
  });
});

describe("buildOutlineTree", () => {
  it("nests lower levels under the nearest higher-level heading", () => {
    const tree = buildOutlineTree([
      { id: "a", level: 1, text: "A" },
      { id: "b", level: 2, text: "B" },
      { id: "c", level: 3, text: "C" },
      { id: "d", level: 2, text: "D" },
      { id: "e", level: 1, text: "E" },
    ]);
    expect(tree).toEqual([
      {
        id: "a", level: 1, text: "A",
        children: [
          { id: "b", level: 2, text: "B", children: [{ id: "c", level: 3, text: "C", children: [] }] },
          { id: "d", level: 2, text: "D", children: [] },
        ],
      },
      { id: "e", level: 1, text: "E", children: [] },
    ]);
  });

  it("keeps a first h2/h3 as a root when no h1 precedes it", () => {
    const tree = buildOutlineTree([
      { id: "b", level: 2, text: "B" },
      { id: "c", level: 3, text: "C" },
    ]);
    expect(tree).toEqual([
      { id: "b", level: 2, text: "B", children: [{ id: "c", level: 3, text: "C", children: [] }] },
    ]);
  });

  it("nests an h3 under the preceding h1 when no h2 exists", () => {
    const tree = buildOutlineTree([
      { id: "a", level: 1, text: "A" },
      { id: "c", level: 3, text: "C" },
    ]);
    expect(tree).toEqual([
      { id: "a", level: 1, text: "A", children: [{ id: "c", level: 3, text: "C", children: [] }] },
    ]);
  });

  it("returns an empty array for no headings", () => {
    expect(buildOutlineTree([])).toEqual([]);
  });
});

describe("matchHeadingByFragment", () => {
  // h4–h6 也进大纲 ⇒ 片段能落到深层级标题上（wikilink 片段跳转与点大纲共用同一条路径）
  it("h4 片段按标题原文命中（深层级同样可跳）", () => {
    const headings = extractOutline("# 台账\n\n#### Day 10\n");

    expect(matchHeadingByFragment(headings, "Day 10")).toEqual({
      id: "day-10",
      level: 4,
      text: "Day 10",
    });
  });

  // 语料里最常见的写法：`[[note#Day 10]]`，片段就是标题原文
  it("Day 10 形态的片段按标题原文整段命中", () => {
    const headings = extractOutline("# 台账\n\n## Day 10\n\n## Day 11\n");

    expect(matchHeadingByFragment(headings, "Day 10")).toEqual({
      id: "day-10",
      level: 2,
      text: "Day 10",
    });
    expect(matchHeadingByFragment(headings, "  Day 11  ")).toEqual({
      id: "day-11",
      level: 2,
      text: "Day 11",
    });
  });

  // 优先级 1 > 2：大小写不敏感那条在前也必须让位给逐字节相等的那条
  it("优先级：逐字节相等（trim 后）先于大小写不敏感相等", () => {
    const headings = [
      { id: "day-10-fold", level: 2 as const, text: "DAY 10" },
      { id: "day-10", level: 2 as const, text: "Day 10" },
    ];

    expect(matchHeadingByFragment(headings, "Day 10")?.id).toBe("day-10");
  });

  it("优先级：折叠空白 + 大小写不敏感是第二条", () => {
    const headings = [
      { id: "hello-world", level: 1 as const, text: "Hello, World!" },
      { id: "hello-world-1", level: 2 as const, text: "hello   world" },
    ];

    expect(matchHeadingByFragment(headings, "  HELLO \t world ")?.id).toBe("hello-world-1");
  });

  it("优先级：前两条都不中时按 slug 相等命中（写在片段里的是 slug 写法）", () => {
    const headings = [{ id: "hello-world", level: 1 as const, text: "Hello, World!" }];

    expect(matchHeadingByFragment(headings, "hello world")?.id).toBe("hello-world");
  });

  // 真实语料：cpp-pointer-vs-reference.md 里的 `#常见错误（周复盘②追问实证）`
  it("CJK + 全角标点 + 圈码的片段按标题原文命中", () => {
    const headings = extractOutline("# 指针与引用\n\n## 常见错误（周复盘②追问实证）\n");

    const matched = matchHeadingByFragment(headings, "常见错误（周复盘②追问实证）");
    expect(matched?.text).toBe("常见错误（周复盘②追问实证）");
    expect(matched?.id).toBe(slugify("常见错误（周复盘②追问实证）"));
  });

  it("只认整段相等：子串、前后缀一律不匹配", () => {
    const headings = extractOutline("## Day 10\n\n## 骨架状态与下一步\n");

    expect(matchHeadingByFragment(headings, "Day")).toBeUndefined();
    expect(matchHeadingByFragment(headings, "Day 10 台账")).toBeUndefined();
    expect(matchHeadingByFragment(headings, "骨架")).toBeUndefined();
  });

  it("落空与空片段都返回 undefined（调用方据此退回原有行为）", () => {
    expect(matchHeadingByFragment(extractOutline("# 标题\n"), "不存在的标题")).toBeUndefined();
    expect(matchHeadingByFragment(extractOutline("# 标题\n"), "   ")).toBeUndefined();
    expect(matchHeadingByFragment([], "标题")).toBeUndefined();
  });
});
