import type { Root } from "mdast";
import type { Plugin } from "unified";

const MAX_CACHED_SOURCE_LENGTH = 1024 * 1024;

/** One immutable parse snapshot per mounted document; transformers receive their own tree.
 * Keep this plugin last in the fixed remark list so the parser has all syntax extensions.
 * The full source and its absolute positions stay intact, including frontmatter.
 */
export function createRemarkParseCache(): Plugin<[], Root> {
  let cached: { source: string; tree: Root } | undefined;
  return function remarkParseCache() {
    const parse = this.parser;
    if (!parse) return;
    this.parser = (source, file) => {
      // Very large files keep the uncached path rather than retaining another large AST.
      if (source.length > MAX_CACHED_SOURCE_LENGTH) {
        cached = undefined;
        return parse(source, file) as Root;
      }
      if (cached?.source === source) return structuredClone(cached.tree);
      const tree = parse(source, file) as Root;
      // Snapshot before currency guards, remark-rehype, or later plugins mutate the result.
      cached = { source, tree: structuredClone(tree) };
      return tree;
    };
  };
}
