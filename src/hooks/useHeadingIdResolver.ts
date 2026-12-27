import { useCallback, useMemo, useRef } from "react";
import { slugify } from "../lib/outline";
import type { HeadingLevel, OutlineHeading } from "../types";

/**
 * 标题 id 分配器：
 * 按「大纲精确匹配 → 公式标题按序兜底 → slugify + 序号」的顺序分配，
 * 保证正文标题 id 与大纲条目一一对应、且同渲染内不重号。
 */
export function useHeadingIdResolver(headings?: OutlineHeading[]) {
  const usedIds = useRef(new Set<string>());
  const fallbackCounter = useRef(0);
  const index = useMemo(() => {
    const exact = new Map<string, OutlineHeading[]>();
    const math = new Map<HeadingLevel, OutlineHeading[]>();
    for (const heading of headings ?? []) {
      const key = `${heading.level}:${heading.text}`;
      const group = exact.get(key) ?? [];
      group.push(heading);
      exact.set(key, group);
      if (heading.segments?.some((s) => s.type === "math") || heading.text.includes("$")) {
        const formulas = math.get(heading.level) ?? [];
        formulas.push(heading);
        math.set(heading.level, formulas);
      }
    }
    return { exact, math };
  }, [headings]);
  const indexRef = useRef(index);
  indexRef.current = index;
  const cursors = useRef(new Map<OutlineHeading[], number>());

  // Reset allocation on every render so document/headings changes do not carry over stale ids.
  usedIds.current = new Set<string>();
  fallbackCounter.current = 0;
  cursors.current = new Map();

  // 【不变量约束（React 19 并发渲染合规，C5）】：
  // resolveHeadingId 必须且仅允许在渲染期被组件（components.h1–h6）同步调用。
  // indexRef 在每次渲染函数体中赋值，分配状态也在同一次渲染中重置。
  // 严禁将其放入事件处理器、useEffect/useLayoutEffect 或 setTimeout 等异步回调中调用，
  // 否则在 React 19 并发中断/重放渲染时，读取到的将是未提交帧或已被废弃 pass 的 stale headings。
  return useCallback(
    (level: HeadingLevel, text: string) => {
      // Each queue advances once per render, including duplicate and formula headings.
      const takeUnused = (candidates: OutlineHeading[] | undefined) => {
        if (!candidates) return undefined;
        let cursor = cursors.current.get(candidates) ?? 0;
        while (cursor < candidates.length) {
          const candidate = candidates[cursor++];
          cursors.current.set(candidates, cursor);
          if (!usedIds.current.has(candidate.id)) return candidate;
        }
        return undefined;
      };
      const exact = takeUnused(indexRef.current.exact.get(`${level}:${text}`));
      if (exact) {
        usedIds.current.add(exact.id);
        return exact.id;
      }

      // 精确匹配失败多半是公式标题：渲染文本与源文本不一致（「$O(n)$」渲染成「O(n)」，
      // 且 KaTeX 输出含 MathML 隐藏副本）。渲染顺序与大纲顺序一致（同源文档），取同级
      // 第一个未使用且源文本含 $ 的标题按序分配。限定含 $ 是为了防止原始 HTML 标题
      //（不在大纲里）误占大纲 id。
      const mathCandidate = takeUnused(indexRef.current.math.get(level));
      if (mathCandidate) {
        usedIds.current.add(mathCandidate.id);
        return mathCandidate.id;
      }

      let baseId = slugify(text) || "heading";
      if (!usedIds.current.has(baseId)) {
        usedIds.current.add(baseId);
        return baseId;
      }

      let suffix = fallbackCounter.current + 1;
      let id = `${baseId}-${suffix}`;
      while (usedIds.current.has(id)) {
        suffix += 1;
        id = `${baseId}-${suffix}`;
      }
      usedIds.current.add(id);
      fallbackCounter.current = suffix;
      return id;
    },
    []
  );
}
