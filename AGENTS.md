# Vellum · 素笺

Tauri 2 + Rust + React 19 + TypeScript + Vite 8 + react-markdown 10 桌面 Markdown 阅读器（Windows / Linux），自定义 CSS（kami 风格，无 Tailwind）。

## 常用命令

```bash
npm run dev                                  # Vite 开发服务器（端口 1420）
npm test                                     # Vitest 单元测试
npm run build                                # tsc + vite build
npm run build:analyze                        # 生成 dist/stats.html 分块报告
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri                                # Tauri CLI（Windows 打包前先 taskkill /IM vellum.exe /F）
node scripts/check-obsidian-corpus.mjs       # Obsidian 语料检查（库不存在则跳过）
node scripts/bench-library-search.mjs        # 库检索性能基准
```

## 核心架构判断与不变量

1. **完整原文与绝对偏移**：传给 `MarkdownDocument` 的 Markdown 字符串永远保持完整原文；frontmatter 仅在 `rehypeObsidian` 阶段换树，不可切片，否则 `editUnits`、`spliceUnit` 与 `taskList` 的绝对偏移全部错位。
2. **渲染 memo 稳定与编辑包裹层**：`MarkdownBody` props 与 `useMarkdownComponents` 返回必须保持引用稳定；`.vellum-unit-wrap` 须保持 `display: contents`，`BlockEditor` 的隐藏/锁高/测高必须作用于 `resolveTarget()` 选出的首个布局盒元素。
3. **统一宽度过渡入口**：凡改变正文宽度、字号、栏宽、侧栏开合或专注态的入口，必须经 `src/hooks/usePinnedLayoutActions.ts` 先调 `beginWidthTransition()` 钉住视口（Chromium 原生 scroll anchoring 不补偿行内尺寸重排）。
4. **共享侧栏与滚动恢复**：目录大纲、库面板（文件/检索/反链）与设置导航共用同一枚 `.outline-sidebar`；阅读位置恢复走三级锚点 + `ResizeObserver` 守护，热重载恢复优先视口锚点。
5. **CSS 级联与导出打印边界**：
   - `src/styles/kami.css` 中任何包含 `.mdlog-widget` 字样的规则（含注释）都必须排在首个 `.mdlog-widget` 规则之后。
   - 需在 `@media print` 压过屏幕态规则时，屏幕态须拆成单选择器（防构建期 minifier 包入 `:is()` 抬高特异度）。
   - 离屏 widget 停帧仅用 `--parked`（`visibility: hidden`），禁止改用 `display: none`；PDF 导出纸面底色须刷在 `@page` 上。
6. **三槽字体栈**：`--font-latin` 默认值必须为 `var(--font-cjk)`；空槽须 `removeProperty`（禁止写空值）；用户指定字面时只写 `"字面", var(--font-*-tail)`。

涉及 Tauri 内嵌资源、发布签名、Linux/AppImage 或真机 CDP 探针时，按需阅读 [docs/agents/domain.md](docs/agents/domain.md)。

## Library search performance benchmark

`node scripts/bench-library-search.mjs` builds the release library and runs the actual `search_library` function on deterministic temporary fixtures (two warmups, nine measured runs per case). It prints raw JSON lines; compare medians only between matching fixtures/build modes. `--compile-only` verifies the runner without collecting timings. The standalone Rust harness requires LTO to match the release library; on Windows/MSVC the runner discovers native Windows import-library directories from Cargo metadata. This measures warmed filesystem/search latency, not UI frame rate or cold startup.
