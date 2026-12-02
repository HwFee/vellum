import react from "@vitejs/plugin-react";
import { defineConfig, defaultExclude } from "vitest/config";
import { visualizer } from "rollup-plugin-visualizer";
import type { Plugin } from "vite";

// KaTeX 官方 CSS 为兼容老浏览器同时引用 woff2/woff/ttf 三种字体格式（共 60 个文件 ~1.2MB）。
// WebView2 是 Chromium 内核，只需要 woff2。构建前在源码层裁掉 woff/ttf 引用，
// Vite 就只会解析并产出 20 个 woff2 文件（~350KB）。
const KATEX_LEGACY_FONT_RE = /,url\([^)]*?\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g;

function katexWoff2Only(): Plugin {
  return {
    name: "katex-woff2-only",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("katex") && id.endsWith(".css")) {
        return { code: code.replace(KATEX_LEGACY_FONT_RE, ""), map: null };
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    katexWoff2Only(),
    // 分析报告只供开发使用，避免把报告嵌入 Tauri 发布包。
    mode === "analyze" && visualizer({
      filename: "dist/stats.html",
      gzipSize: true,
      brotliSize: true,
      open: false,
    }),
  ],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2022",
    minify: !process.env.TAURI_DEBUG,
    sourcemap: !!process.env.TAURI_DEBUG,
    // WebView2 是 Chromium 内核，原生支持动态 import，无需 modulepreload polyfill
    modulePreload: { polyfill: false },
    rollupOptions: {
      preserveEntrySignatures: false,
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: [
            // 优先认领 React：否则高亮 chunk 递归认领 react 依赖，
            // 入口反过来静态依赖高亮，按需加载失效。
            {
              name: "vendor-react",
              test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            // 不把 micromark 共用的字符解码器拉进高亮块，否则入口仍会预载整块。
            {
              name: "syntax-highlighter",
              test: /node_modules[\\/]react-syntax-highlighter[\\/]/,
              priority: 20,
              includeDependenciesRecursively: false,
            },
            { name: "katex", test: /node_modules[\\/]katex[\\/]/, priority: 20 },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/test/setup.ts",
    // pi/ 下是 pi 扩展与技能（node:test 用例、另一套 tsconfig），不属于前端测试面
    exclude: [...defaultExclude, "dist/**", "pi/**"],
  },
}));
