import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

function stripCodeBlocks(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]+`/g, "");
}

function extractRelativeTargets(md: string): string[] {
  const cleaned = stripCodeBlocks(md);
  const targets: string[] = [];
  for (const match of cleaned.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const raw = match[1].replace(/^<|>$/g, "");
    if (/^(?:https?:|mailto:|data:|wikilink:|#)/i.test(raw)) continue;
    const withoutQuery = raw.split("#")[0].split("?")[0];
    if (withoutQuery) targets.push(withoutQuery);
  }
  return targets;
}

describe("documentation integrity", () => {
  it("resolves all relative markdown links and images across tracked docs", () => {
    const tracked = execFileSync("git", ["ls-files", "*.md", "**/*.md"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((rel) => rel !== "CHANGELOG.md" && !rel.startsWith("samples/") || rel === "samples/assets/README.md");

    expect(tracked.length).toBeGreaterThan(0);

    for (const rel of tracked) {
      const abs = path.join(ROOT, rel);
      const content = readFileSync(abs, "utf8");
      for (const target of extractRelativeTargets(content)) {
        const resolved = path.resolve(path.dirname(abs), target);
        expect(existsSync(resolved), `Broken link in ${rel}: ${target} -> ${resolved}`).toBe(true);
      }
    }
  });

  it("human-facing docs do not reference deleted pi/skills or pi/extensions paths", () => {
    for (const rel of ["README.md", "DESIGN.md", "samples/assets/README.md"]) {
      const content = readFileSync(path.join(ROOT, rel), "utf8");
      expect(content, `${rel} mentions deleted pi/skills`).not.toMatch(/pi\/skills\//);
      expect(content, `${rel} mentions deleted pi/extensions`).not.toMatch(/pi\/extensions\//);
    }
  });
});
