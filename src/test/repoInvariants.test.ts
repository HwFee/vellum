import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(ROOT, relPath), "utf8");
}

function parseCssVarBlock(css: string, selectorRegex: RegExp): Map<string, string> {
  const match = css.match(selectorRegex);
  if (!match) {
    throw new Error(`CSS block not found for ${selectorRegex}`);
  }
  const block = match[1];
  const vars = new Map<string, string>();
  for (const decl of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars.set(`--${decl[1]}`, decl[2].trim().toLowerCase());
  }
  return vars;
}

function parseDesignColorSection(yamlFrontmatter: string, section: "colors" | "dark-colors"): Map<string, string> {
  const lines = yamlFrontmatter.split(/\r?\n/);
  const result = new Map<string, string>();
  let inSection = false;
  for (const line of lines) {
    if (!inSection) {
      if (line.trim() === `${section}:`) {
        inSection = true;
      }
      continue;
    }
    if (/^[a-zA-Z0-9_-]+:/.test(line)) {
      break;
    }
    const kv = line.match(/^\s{2}([a-z0-9-]+):\s*"?(#[0-9a-fA-F]{3,8})"?\s*$/);
    if (kv) {
      result.set(kv[1], kv[2].toLowerCase());
    }
  }
  return result;
}

describe("repo structural invariants", () => {
  it("CodeBlock.tsx uses PrismLight (never PrismAsyncLight) with bounded language imports", () => {
    const src = readRepoFile("src/components/CodeBlock.tsx");
    expect(src).toMatch(/import\s*\{[^}]*\bPrismLight\b[^}]*\}\s*from\s*["']react-syntax-highlighter["']/);
    expect(src).not.toContain("PrismAsyncLight");
    const registrations = src.match(/SyntaxHighlighter\.registerLanguage\(/g) ?? [];
    expect(registrations.length).toBeGreaterThan(0);
    expect(registrations.length).toBeLessThanOrEqual(25);
  });

  it("MarkdownDocument.tsx preserves rehype pipeline order: sanitize -> obsidian -> editUnits -> search -> katex", () => {
    const src = readRepoFile("src/components/MarkdownDocument.tsx");
    const bodyMatch = src.match(/const rehypePlugins:\s*PluggableList\s*=\s*useMemo\(\(\)\s*=>\s*\{([\s\S]*?)\n\s*\},\s*\[/);
    expect(bodyMatch).not.toBeNull();
    const block = bodyMatch![1];
    const returnStart = block.indexOf("return [");
    expect(returnStart).toBeGreaterThan(-1);
    const pipeline = block.slice(returnStart);

    const idxSanitize = pipeline.indexOf("rehypeSanitize");
    const idxObsidian = pipeline.indexOf("rehypeObsidian");
    const idxEdit = pipeline.indexOf("editPlugins");
    const idxSearch = pipeline.indexOf("rehypeSearchHighlights");
    const idxKatex = pipeline.indexOf("rehypeKatex");

    expect(idxSanitize).toBeGreaterThan(-1);
    expect(idxObsidian).toBeGreaterThan(idxSanitize);
    expect(idxEdit).toBeGreaterThan(idxObsidian);
    expect(idxSearch).toBeGreaterThan(idxEdit);
    expect(idxKatex).toBeGreaterThan(idxSearch);
    expect(src).toMatch(/const editPlugins:\s*PluggableList\s*=\s*editable\s*\?\s*\[\[rehypeEditUnits,\s*editUnitOptions\]\]\s*:\s*\[\]/);
  });

  it("App.tsx keeps sidebar closed by default and routes layout/width setters only through usePinnedLayoutActions", () => {
    const src = readRepoFile("src/App.tsx");
    expect(src).toMatch(/useOutlineOpen\(false\)/);

    const pinnedCall = src.match(/usePinnedLayoutActions\(\{([\s\S]*?)\}\)/);
    expect(pinnedCall).not.toBeNull();
    const pinnedArgs = pinnedCall![1];

    for (const rawSetter of ["toggleOutline", "setIsOutlineOpen", "setOutlineWidth", "setReaderSettings"]) {
      expect(pinnedArgs).toContain(rawSetter);
      const matches = Array.from(src.matchAll(new RegExp(`\\b${rawSetter}\\b`, "g")));
      // Allowed occurrences: destructuring declaration + passing into usePinnedLayoutActions
      expect(matches.length, `${rawSetter} leaked outside usePinnedLayoutActions`).toBe(2);
    }
  });

  it("keeps root katex and rehype-katex nested katex versions strictly aligned in package-lock.json", () => {
    const lock = JSON.parse(readRepoFile("package-lock.json")) as {
      packages: Record<string, { version?: string }>;
    };
    const katexVersions = Object.entries(lock.packages)
      .filter(([pkgPath]) => pkgPath === "node_modules/katex" || pkgPath.endsWith("/node_modules/katex"))
      .map(([pkgPath, info]) => ({ pkgPath, version: info.version }));

    expect(katexVersions.length).toBeGreaterThanOrEqual(1);
    const unique = new Set(katexVersions.map((entry) => entry.version));
    expect(unique.size).toBe(1);
  });

  it("keeps DESIGN.md light and dark color tokens in exact parity with src/styles/kami.css", () => {
    const design = readRepoFile("DESIGN.md");
    const fmMatch = design.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    expect(fmMatch).not.toBeNull();
    const fm = fmMatch![1];

    const css = readRepoFile("src/styles/kami.css");
    const lightVars = parseCssVarBlock(css, /:root\s*\{([\s\S]*?)\n\}/);
    const darkVars = parseCssVarBlock(css, /:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);

    const mapTokenName = (key: string) => (key === "primary" ? "--brand" : `--${key}`);

    const lightDesign = parseDesignColorSection(fm, "colors");
    expect(lightDesign.size).toBeGreaterThan(10);
    for (const [key, hex] of lightDesign) {
      if (key === "danger" || key === "danger-active") continue;
      const cssVar = mapTokenName(key);
      expect(lightVars.get(cssVar), `light ${cssVar}`).toBe(hex);
    }

    const darkDesign = parseDesignColorSection(fm, "dark-colors");
    expect(darkDesign.size).toBeGreaterThan(10);
    for (const [key, hex] of darkDesign) {
      const cssVar = mapTokenName(key);
      expect(darkVars.get(cssVar), `dark ${cssVar}`).toBe(hex);
    }
  });
});
