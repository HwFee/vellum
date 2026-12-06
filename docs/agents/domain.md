# 领域运行与发布备忘

仅收录构建/平台/真机探针中无法由单测直接覆盖的运行差异。

## Tauri `custom-protocol` 与 `dist/` 缓存

- `src-tauri/Cargo.toml` 已启用 `tauri/custom-protocol`，因此本地运行 `npm run tauri dev` 或跑过 `cargo test` 后，exe 可能加载编译期内嵌的 `dist/`（`http://tauri.localhost/`）而非 `localhost:1420`。
- 改完前端后运行 CDP 探针或验证桌面端前，必须先执行 `npm run build`（必要时 `cargo clean -p vellum`）。
- Windows 打包前先 `taskkill /IM vellum.exe /F` 释放二进制占用，否则链接阶段会报 `os error 5`。

## 自动更新与签名发布

- `bundle.createUpdaterArtifacts: true` 开启后，发布打包必须提供环境变量 `TAURI_SIGNING_PRIVATE_KEY`（密钥串本身；`TAURI_SIGNING_PRIVATE_KEY_PATH` 在 Windows 下不一定生效）。
- 更换签名公钥时须先发布含新 `pubkey` 的版本，再由 CI 生成并上传 `latest.json`（`check()` 不验签而 `download()` 验签）。
- `plugins.updater.requireSignedVersion` 暂不可开启：当前 `@tauri-apps/cli` 产出的 `.sig` trusted comment 尚未写入 `version:` 字段，开启会导致所有更新验签失败。

## Linux / WSLg 与 AppImage

- 本机 WSL（Ubuntu 24.04 / glibc 2.39）仅用于本地开发校验（代码同步至 WSL 文件系统后 `npm ci && npm run build && cargo test`）；对外分发的 `.AppImage` 与 `.deb` 一律通过 `.github/workflows/appimage.yml`（Ubuntu 22.04）构建。
- Linux 构建 AppImage 需先执行一轮拉取缓存，再 `chmod 755 ~/.cache/tauri/*` 后重打包，并运行 `bash scripts/check-appimage-perms.sh <AppImage>` 校验。
- Linux PDF 导出走 WebKitGTK `PrintOperation`，不支持 CSS `@page` 边盒页眉/页脚。

## 真机 CDP 探针

- 所有 `scripts/cdp-*.mjs` 脚本通过 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` 独占连接 release exe：
  - `scripts/cdp-verify.mjs`：基础 CSP / ACL / 图标 / 关窗校验
  - `scripts/cdp-obsidian-verify.mjs`：Obsidian 语法与标题定稿校验
  - `scripts/cdp-reader-fonts.mjs`：三槽字体与 Ctrl+滚轮校验
  - `scripts/cdp-perf-scroll.mjs` / `scripts/cdp-sidebar-jump.mjs`：滚轮锁存与侧栏跳位校验
