import { useEffect, useMemo, useRef, useState } from "react";
import { buildOutlineTree, type OutlineNode } from "../lib/outline";
import { animateScrollTo } from "../lib/smoothScroll";
import { HEADING_LABELS, type HeadingScript } from "../lib/headingLabels";
import type { OutlineHeading } from "../types";

// 懒加载 KaTeX：保持其独立分块，不进入启动主包 index-*.js
type KatexModule = typeof import("katex").default;
let cachedKatex: KatexModule | null = null;
let katexPromise: Promise<KatexModule> | null = null;

function loadKatex(): Promise<KatexModule> {
  if (cachedKatex) return Promise.resolve(cachedKatex);
  if (!katexPromise) {
    katexPromise = import("katex").then((mod) => {
      cachedKatex = mod.default ?? (mod as unknown as KatexModule);
      return cachedKatex;
    });
  }
  return katexPromise;
}

type OutlinePanelProps = {
  headings: OutlineHeading[];
  activeHeadingId?: string;
  onSelectHeading?: (id: string) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  matchCount: number;
  activeMatchIndex: number;
  /// deferred 搜索词尚未跟进（urgent 渲染）时为 true：此刻的 matchCount 还是**上一轮**
  /// 查询的结果，凭它下「无匹配」的结论会闪一帧假话（大文档上这一帧能停留可见的时长）
  searchQueryPending?: boolean;
  onNextMatch: () => void;
  onPrevMatch: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  /// 题头槽位：默认渲染「目錄」题头；侧栏页签接管时传进来
  header?: React.ReactNode;
  /// 默认题头的字形（繁体出厂 / 简体）；页签题头接管时此 prop 不起作用
  headerScript?: HeadingScript;
};

const CN_NUMS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/// 将阿拉伯序号转为中文数字（大纲一级标题编号用），支持 1–99。
function toChineseNumeral(n: number): string {
  if (n <= 10) return CN_NUMS[n - 1];
  if (n < 20) return "十" + (n % 10 === 0 ? "" : CN_NUMS[(n % 10) - 1]);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return CN_NUMS[tens - 1] + "十" + (ones === 0 ? "" : CN_NUMS[ones - 1]);
}

/// 描边入场的笔顺（kami.css `.icon-draw` 按 --i 依次描出）
const iconStagger = (n: number) => ({ "--i": n }) as React.CSSProperties;

function SearchIcon() {
  return (
    <svg className="icon-draw" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle style={iconStagger(0)} pathLength="1" cx="11" cy="11" r="7" />
      <line style={iconStagger(1)} pathLength="1" x1="16.5" y1="16.5" x2="21" y2="21" />
    </svg>
  );
}

function ChevronUpIcon() {
  return (
    <svg className="icon-draw icon-chev icon-chev--up" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline style={iconStagger(0)} pathLength="1" points="18 15 12 9 6 15" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg className="icon-draw icon-chev icon-chev--down" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline style={iconStagger(0)} pathLength="1" points="6 9 12 15 18 9" />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg className="icon-draw" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line style={iconStagger(0)} pathLength="1" x1="7" y1="7" x2="17" y2="17" />
      <line style={iconStagger(1)} pathLength="1" x1="17" y1="7" x2="7" y2="17" />
    </svg>
  );
}

function OutlineItems({
  nodes,
  activeHeadingId,
  onSelectHeading,
  renderedMath,
}: {
  nodes: OutlineNode[];
  activeHeadingId?: string;
  onSelectHeading?: (id: string) => void;
  renderedMath: ReadonlyMap<string, string>;
}) {
  return (
    <ul className="outline-panel__list">
      {nodes.map((node, index) => {
        const numeral = node.level === 1 ? toChineseNumeral(index + 1) : null;
        // 层级类恒带（l1–l6）：l4–l6 的缩进档与淡色在 kami.css 里按它命中；
        // 编号仍只给 h1（中文数字是「章」的记号，深层级不参与）
        return (
          <li key={node.id} className="outline-panel__item">
            <button
              type="button"
              className={`outline-panel__link outline-panel__link--l${node.level} ${node.segments?.length ? "outline-panel__link--has-math" : ""} ${node.id === activeHeadingId ? "outline-panel__link--active" : ""}`}
              aria-label={node.text || undefined}
              title={node.text || undefined}
              onClick={() => onSelectHeading?.(node.id)}
            >
              {numeral !== null && (
                <span className="outline-panel__num">{numeral}、</span>
              )}
              {node.segments && node.segments.length > 0
                ? node.segments.map((seg, i) => {
                    if (seg.type === "text") return seg.value;
                    const html = renderedMath.get(seg.value);
                    return html ? (
                      <span
                        key={i}
                        className="outline-panel__math"
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                    ) : (
                      seg.value
                    );
                  })
                : node.text || "\u00A0"}
            </button>
            {node.children.length > 0 ? (
              <OutlineItems
                nodes={node.children}
                activeHeadingId={activeHeadingId}
                onSelectHeading={onSelectHeading}
                renderedMath={renderedMath}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function OutlinePanel({
  headings,
  activeHeadingId,
  onSelectHeading,
  searchQuery,
  onSearchChange,
  matchCount,
  activeMatchIndex,
  searchQueryPending = false,
  onNextMatch,
  onPrevMatch,
  searchInputRef,
  header,
  headerScript = "traditional",
}: OutlinePanelProps) {
  const navRef = useRef<HTMLElement>(null);
  const scrollCancelRef = useRef<(() => void) | null>(null);
  const isSearching = searchQuery.length > 0;
  // 大纲树只在 headings 变化时重建，搜索输入等高频渲染不再重复计算
  const outlineTree = useMemo(() => buildOutlineTree(headings), [headings]);
  const hasMathHeadings = useMemo(
    () => headings.some((h) => Boolean(h.segments?.length)),
    [headings]
  );
  const [katex, setKatex] = useState<KatexModule | null>(() => cachedKatex);

  useEffect(() => {
    if (!hasMathHeadings || katex) return;
    let cancelled = false;
    void loadKatex().then((mod) => {
      if (!cancelled) setKatex(() => mod);
    });
    return () => {
      cancelled = true;
    };
  }, [hasMathHeadings, katex]);

  const renderedMath = useMemo(() => {
    const map = new Map<string, string>();
    if (!katex || !hasMathHeadings) return map;
    for (const h of headings) {
      if (!h.segments) continue;
      for (const seg of h.segments) {
        if (seg.type !== "math" || map.has(seg.value)) continue;
        map.set(
          seg.value,
          katex.renderToString(seg.value, {
            throwOnError: false,
            strict: "ignore",
            displayMode: false,
          })
        );
      }
    }
    return map;
  }, [headings, hasMathHeadings, katex]);

  // 所有正文滚动（普通滚动、搜索输入/删除/导航跳转）都会经滚动监听更新
  // activeHeadingId，大纲始终跟随。高频变化时原生 smooth scrollIntoView 被连续打断
  // 会"近距离慢挪、远距离直跳"；这里手动计算 block:"nearest" 目标位置，用自定义缓动
  // 从当前位置接续动画（同容器新动画自动顶掉旧的），保证大纲始终平滑跟随不抖动。
  useEffect(() => {
    if (!activeHeadingId) return;
    const active = navRef.current?.querySelector(".outline-panel__link--active");
    const container = active?.closest(".outline-panel__scroll");
    if (!active || !container) return;

    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    let target: number | null = null;
    if (activeRect.top < containerRect.top) {
      target = container.scrollTop + (activeRect.top - containerRect.top) - 8;
    } else if (activeRect.bottom > containerRect.bottom) {
      target = container.scrollTop + (activeRect.bottom - containerRect.bottom) + 8;
    }
    if (target === null) return;

    scrollCancelRef.current?.();
    scrollCancelRef.current = animateScrollTo(container as HTMLElement, target);
  }, [activeHeadingId]);

  // 卸载时取消进行中的跟随动画
  useEffect(() => () => scrollCancelRef.current?.(), []);

  return (
    <nav ref={navRef} className="outline-panel" aria-label="文档大纲">
      {header ?? (
        <div className="outline-panel__header">{HEADING_LABELS.outline[headerScript]}</div>
      )}

      {/* 搜索框 — 样式 C 描边式 */}
      <div className={`outline-search ${isSearching ? "outline-search--active" : ""}`}>
        <span className="outline-search__icon" aria-hidden="true">
          <SearchIcon />
        </span>
        <input
          ref={searchInputRef}
          type="text"
          className="outline-search__input"
          placeholder="寻章…"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.shiftKey) {
              e.preventDefault();
              onPrevMatch();
            } else if (e.key === "Enter") {
              e.preventDefault();
              onNextMatch();
            } else if (e.key === "Escape") {
              onSearchChange("");
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label="搜索文档内容"
        />
        {isSearching ? (
          <span className="outline-search__results">
            <span className="outline-search__count" aria-live="polite">
              {matchCount > 0
                ? `${activeMatchIndex + 1}/${matchCount}`
                : searchQueryPending
                  ? "…"
                  : "无匹配"}
            </span>
            <button type="button" className="outline-search__nav" onClick={onPrevMatch} aria-label="上一个匹配" title="上一个 (Shift+Enter)">
              <ChevronUpIcon />
            </button>
            <button type="button" className="outline-search__nav" onClick={onNextMatch} aria-label="下一个匹配" title="下一个 (Enter)">
              <ChevronDownIcon />
            </button>
            <button
              type="button"
              className="outline-search__nav outline-search__clear"
              aria-label="清除搜索"
              title="清除搜索"
              onClick={() => {
                onSearchChange("");
                searchInputRef.current?.focus();
              }}
            >
              <ClearIcon />
            </button>
          </span>
        ) : (
          <kbd className="outline-search__kbd">Ctrl K</kbd>
        )}
      </div>

      {/* 大纲列表独立滚动：搜索框固定在滚动区外，跟随滚动不会把激活项藏到搜索框后，
          搜索框位置也不会随侧栏滚动上浮（连点上/下导航按钮不会误点） */}
      <div className="outline-panel__scroll">
        {headings.length === 0 ? (
          <p className="outline-panel__empty">本文档暂无目录</p>
        ) : (
          <OutlineItems
            nodes={outlineTree}
            activeHeadingId={activeHeadingId}
            onSelectHeading={onSelectHeading}
            renderedMath={renderedMath}
          />
        )}
      </div>
    </nav>
  );
}
