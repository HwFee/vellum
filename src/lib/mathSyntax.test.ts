import type { Paragraph, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Math as MathNode } from "mdast-util-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { PARSE_OPTIONS } from "./editUnits";
import { REMARK_PLUGINS } from "./remarkPlugins";

function parseWithEditUnits(markdown: string): Root {
  return fromMarkdown(markdown, PARSE_OPTIONS) as Root;
}

function parseWithRemark(markdown: string): Root {
  const processor = unified().use(remarkParse).use(REMARK_PLUGINS);
  const tree = processor.parse(markdown);
  return processor.runSync(tree, markdown) as Root;
}

function parseBoth(markdown: string): Root {
  const editTree = parseWithEditUnits(markdown);
  const remarkTree = parseWithRemark(markdown);
  // Both pipelines must agree on top-level node types and byte offsets.
  expect(editTree.children.map((n) => [n.type, n.position?.start.offset, n.position?.end.offset])).toEqual(
    remarkTree.children.map((n) => [n.type, n.position?.start.offset, n.position?.end.offset])
  );
  return editTree;
}

describe("vellumMath mathFlow", () => {
  it("parses standard bare-fenced display math", () => {
    const tree = parseBoth("$$\na = b\n$$\n");
    expect(tree.children).toHaveLength(1);
    const node = tree.children[0] as MathNode;
    expect(node.type).toBe("math");
    expect(node.meta).toBeNull();
    expect(node.value).toBe("a = b");
  });

  it("keeps opening-line content raw and closes on end-of-line $$ without swallowing following markdown", () => {
    const md = [
      "$$\\text{s.t.}\\quad\\begin{cases}",
      "x_{11}+x_{12}\\le u_1,\\\\",
      "\\!\\Big\\{a\\,b\\Big\\}",
      "\\end{cases}$$",
      "",
      "## 下一节",
      "",
      "- 列表项",
    ].join("\n");

    const tree = parseBoth(md);
    expect(tree.children.map((n) => n.type)).toEqual(["math", "heading", "list"]);

    const mathNode = tree.children[0] as MathNode;
    expect(mathNode.meta).toBeNull();
    expect(mathNode.value).toBe(
      "\\text{s.t.}\\quad\\begin{cases}\nx_{11}+x_{12}\\le u_1,\\\\\n\\!\\Big\\{a\\,b\\Big\\}\n\\end{cases}"
    );
  });

  it("handles opening content with bare closing fence", () => {
    const md = "$$\\begin{cases}\nx = 1\n\\end{cases}\n$$\n";
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    const mathNode = tree.children[0] as MathNode;
    expect(mathNode.type).toBe("math");
    expect(mathNode.meta).toBeNull();
    expect(mathNode.value).toBe("\\begin{cases}\nx = 1\n\\end{cases}");
  });

  it("handles bare opening fence with end-of-line closing fence", () => {
    const md = "$$\n\\begin{cases}\nx = 1\n\\end{cases}$$\n";
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    const mathNode = tree.children[0] as MathNode;
    expect(mathNode.type).toBe("math");
    expect(mathNode.meta).toBeNull();
    expect(mathNode.value).toBe("\\begin{cases}\nx = 1\n\\end{cases}");
  });

  it.each([
    ["$$E = mc^2$$", "E = mc^2"],
    ["$$ E = mc^2 $$", "E = mc^2 "],
    ["$$x\\\\$$", "x\\\\"],
    ["$$a$b$$", "a$b"],
    ["$$\\$5$$", "\\$5"],
    ["$$ $$", ""],
  ])("parses single-line display math %s", (md, expectedValue) => {
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    const node = tree.children[0] as MathNode;
    expect(node.type).toBe("math");
    expect(node.meta).toBeNull();
    expect(node.value).toBe(expectedValue);
  });

  it("preserves trailing TeX control space before inline closing $$", () => {
    const md = "$$\nx\\ $$\n";
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    const node = tree.children[0] as MathNode;
    expect(node.type).toBe("math");
    expect(node.value).toBe("x\\ ");
  });

  it("interrupts a preceding paragraph line without a blank line and handles consecutive blocks", () => {
    const md = [
      "**模型（一般形式）**",
      "$$\\min z=w_{11}x_{11}$$",
      "$$\\text{s.t.}\\quad\\begin{cases}",
      "x=1",
      "\\end{cases}$$",
      "",
      "**标准形式**",
    ].join("\n");

    const tree = parseBoth(md);
    expect(tree.children.map((n) => n.type)).toEqual([
      "paragraph",
      "math",
      "math",
      "paragraph",
    ]);

    for (let i = 1; i < tree.children.length; i += 1) {
      expect(tree.children[i].position!.start.offset!).toBeGreaterThanOrEqual(
        tree.children[i - 1].position!.end.offset!
      );
    }

    expect((tree.children[1] as MathNode).value).toBe("\\min z=w_{11}x_{11}");
    expect((tree.children[2] as MathNode).value).toBe(
      "\\text{s.t.}\\quad\\begin{cases}\nx=1\n\\end{cases}"
    );
  });

  it.each([
    ["$$a$$ 和 $$b$$", 2],
    ["$$x$$.", 1],
    ["foo $$a$b$$ bar", 1],
    ["$$ $$ foo", 1],
  ])("keeps %s inline inside a paragraph", (md, expectedInlineCount) => {
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].type).toBe("paragraph");
    const para = tree.children[0] as Paragraph;
    const inlineMathCount = para.children.filter((c) => c.type === "inlineMath").length;
    expect(inlineMathCount).toBe(expectedInlineCount);
  });

  it.each(["$$x$", "$$foo", "$$x$\nmore", "$$a$$$"])(
    "rejects unclosed or malformed mathFlow %j",
    (md) => {
      const tree = parseBoth(md);
      expect(tree.children.every((n) => n.type !== "math")).toBe(true);
    }
  );

  it("handles escaped \\$ on opening line continuing to multi-line close, and rejects \\\\$", () => {
    const valid = "$$\\text{cost } \\$5 +\ny = 1$$";
    const validTree = parseBoth(valid);
    expect(validTree.children).toHaveLength(1);
    expect(validTree.children[0].type).toBe("math");
    expect((validTree.children[0] as MathNode).value).toBe("\\text{cost } \\$5 +\ny = 1");

    const invalid = "$$x\\\\$\nmore";
    const invalidTree = parseBoth(invalid);
    expect(invalidTree.children.every((n) => n.type !== "math")).toBe(true);
  });

  it("does not close a continuation line on mismatched $$$", () => {
    const md = "$$\na$$$\nb\n$$\n";
    const tree = parseBoth(md);
    expect(tree.children).toHaveLength(1);
    const node = tree.children[0] as MathNode;
    expect(node.type).toBe("math");
    expect(node.value).toBe("a$$$\nb");
  });

  it("works inside blockquotes, respects lazy continuation, and works inside list items", () => {
    const bq = "> $$\\begin{cases}\n> x = 1\n> \\end{cases}$$\n";
    const bqTree = parseBoth(bq);
    expect(bqTree.children).toHaveLength(1);
    expect(bqTree.children[0].type).toBe("blockquote");
    const bqMath = (bqTree.children[0] as { children: MathNode[] }).children[0];
    expect(bqMath.type).toBe("math");
    expect(bqMath.value).toBe("\\begin{cases}\nx = 1\n\\end{cases}");

    const lazy = "> $$\n> a = b\nnot in blockquote\n";
    const lazyTree = parseBoth(lazy);
    expect(lazyTree.children.map((n) => n.type)).toEqual(["blockquote", "paragraph"]);

    const list = "- 项\n\n  $$\\begin{pmatrix}\n  1 & 0\n  \\end{pmatrix}$$\n";
    const listTree = parseBoth(list);
    expect(listTree.children).toHaveLength(1);
    expect(listTree.children[0].type).toBe("list");
    const listItem = (listTree.children[0] as { children: Array<{ children: Array<{ type: string; value?: string }> }> }).children[0];
    expect(listItem.children.map((c) => c.type)).toEqual(["paragraph", "math"]);
    expect(listItem.children[1].value).toBe("\\begin{pmatrix}\n1 & 0\n\\end{pmatrix}");
  });

  it("respects 0-3 space indentation, keeps 4-space indented $$ as content, handles $$$ fences and CRLF", () => {
    const indented = "   $$a = b$$\n";
    const indentedTree = parseBoth(indented);
    expect(indentedTree.children).toHaveLength(1);
    expect((indentedTree.children[0] as MathNode).type).toBe("math");

    const fourSpaceContent = "$$\n    $$\na = b\n$$\n";
    const fourSpaceTree = parseBoth(fourSpaceContent);
    expect(fourSpaceTree.children).toHaveLength(1);
    expect((fourSpaceTree.children[0] as MathNode).value).toBe("    $$\na = b");

    const tripleFence = "$$$a$$b$$$";
    const tripleTree = parseBoth(tripleFence);
    expect(tripleTree.children).toHaveLength(1);
    expect((tripleTree.children[0] as MathNode).value).toBe("a$$b");

    const crlf = "$$\r\na = b\r\n$$\r\n$$\\begin{cases}\r\nx=1\r\n\\end{cases}$$\r\n";
    const crlfTree = parseBoth(crlf);
    expect(crlfTree.children.map((n) => n.type)).toEqual(["math", "math"]);
    expect((crlfTree.children[0] as MathNode).value).toBe("a = b");
    expect((crlfTree.children[1] as MathNode).value).toBe("\\begin{cases}\r\nx=1\r\n\\end{cases}");
  });

  it("preserves currency guard behavior in remark pipeline", () => {
    const currency1 = parseWithRemark("价格在 $5 和 $10 之间");
    const para1 = currency1.children[0] as Paragraph;
    expect(para1.children.every((c) => c.type !== "inlineMath")).toBe(true);

    const currency2 = parseWithRemark("$$5 and $$10");
    expect(currency2.children[0].type).toBe("paragraph");
    const para2 = currency2.children[0] as Paragraph;
    expect(para2.children.every((c) => c.type !== "inlineMath")).toBe(true);
  });

  it("parses the LP transportation problem snippet accurately", () => {
    const md = [
      "### 解答",
      "",
      "**模型（一般形式）**",
      "$$\\min z=w_{11}x_{11}+w_{12}x_{12}+w_{21}x_{21}+w_{22}x_{22}$$",
      "$$\\text{s.t.}\\quad\\begin{cases}",
      "x_{11}+x_{12}\\le u_1,\\\\",
      "x_{21}+x_{22}\\le u_2,\\\\",
      "x_{11}+x_{21}\\ge v_1,\\\\",
      "x_{12}+x_{22}\\ge v_2,\\\\",
      "x_{11},x_{12},x_{21},x_{22}\\ge0.",
      "\\end{cases}$$",
      "",
      "**标准形式**（引入 $x_{13},x_{23}$ 为供应松弛量，$x_{31},x_{32}$ 为需求剩余量，全部 $\\ge0$）",
      "$$\\min z=w_{11}x_{11}+w_{12}x_{12}+w_{21}x_{21}+w_{22}x_{22}+0\\cdot x_{13}+0\\cdot x_{23}+0\\cdot x_{31}+0\\cdot x_{32}$$",
      "$$\\text{s.t.}\\quad\\begin{cases}",
      "x_{11}+x_{12}+x_{13}=u_1,\\\\",
      "x_{21}+x_{22}+x_{23}=u_2,\\\\",
      "x_{11}+x_{21}-x_{31}=v_1,\\\\",
      "x_{12}+x_{22}-x_{32}=v_2,\\\\",
      "x_{11},x_{12},x_{21},x_{22},x_{13},x_{23},x_{31},x_{32}\\ge0.",
      "\\end{cases}$$",
      "写成矩阵形式：$x=(x_{11},x_{12},x_{21},x_{22},x_{13},x_{23},x_{31},x_{32})^T$，",
      "$$c=(w_{11},w_{12},w_{21},w_{22},0,0,0,0)^T,\\qquad b=(u_1,u_2,v_1,v_2)^T,$$",
      "$$A=\\begin{pmatrix}",
      "1&1&0&0&1&0&0&0\\\\",
      "0&0&1&1&0&1&0&0\\\\",
      "1&0&1&0&0&0&-1&0\\\\",
      "0&1&0&1&0&0&0&-1",
      "\\end{pmatrix}.$$",
      "",
      "**说明 / 易错**",
      "- 说明条目一",
      "",
      "---",
      "",
      "## 第 6 题（11 分）三对角矩阵：Jacobi 与 Gauss-Seidel 收敛的等价性",
    ].join("\n");

    const tree = parseBoth(md);
    expect(tree.children.map((n) => n.type)).toEqual([
      "heading",
      "paragraph",
      "math",
      "math",
      "paragraph",
      "math",
      "math",
      "paragraph",
      "math",
      "math",
      "paragraph",
      "list",
      "thematicBreak",
      "heading",
    ]);

    const mathNodes = tree.children.filter((n): n is MathNode => n.type === "math");
    expect(mathNodes).toHaveLength(6);
    expect(mathNodes.every((m) => m.meta === null)).toBe(true);
    expect(mathNodes[1].value).toContain("\\text{s.t.}\\quad\\begin{cases}");
    expect(mathNodes[1].value).toContain("\\end{cases}");
    expect(mathNodes[5].value).toContain("A=\\begin{pmatrix}");
    expect(mathNodes[5].value).toContain("\\end{pmatrix}.");
  });
});
