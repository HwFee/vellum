// node scripts/bench-startup.mjs <release.exe> <document.md> [runs=5]
// New process per run, warmed OS/WebView cache. Measures real body + fonts + window + paint.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";

if (process.platform !== "win32") throw new Error("Requires release WebView2 on Windows");
const exe = path.resolve(process.argv[2] ?? "src-tauri/target/release/vellum.exe");
const file = path.resolve(process.argv[3] ?? "samples/sample.md");
const runs = Number(process.argv[4] ?? 5);
if (!fs.existsSync(exe) || !fs.existsSync(file)) throw new Error("Executable and document must exist");
if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error("Use 1–20 runs");
const processes = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
const names = new Set(["vellum.exe", path.basename(exe).toLowerCase()]);
if (processes.split(/\r?\n/).some((line) => names.has(line.split('"')[1]?.toLowerCase()))) {
  throw new Error("Close other Vellum instances first");
}
const settings = path.join(process.env.APPDATA, "local.vellum/settings.json");
const backup = fs.existsSync(settings) ? fs.readFileSync(settings) : null;
const positions = path.join(path.dirname(settings), "scroll-positions.json");
const positionsBackup = fs.existsSync(positions) ? fs.readFileSync(positions) : null;
const template = JSON.stringify({ ...JSON.parse(backup?.toString() ?? "{}"), autoCheckUpdates: false });
fs.mkdirSync(path.dirname(settings), { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const samples = [];
try {
  for (let run = 0; run < runs; run++) {
    fs.writeFileSync(settings, template);
    const start = performance.now();
    const child = spawn(exe, [file], {
      stdio: "ignore", windowsHide: true,
      env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9225" },
    });
    const exited = once(child, "exit");
    void exited.catch(() => {});
    let ws;
    try {
      const deadline = performance.now() + 30000;
      let page;
      while (!page && performance.now() < deadline) {
        try {
          const targets = await (await fetch("http://127.0.0.1:9225/json/list", { signal: AbortSignal.timeout(500) })).json();
          page = targets.find((target) => target.type === "page" && target.url.includes("tauri.localhost"));
        } catch { /* WebView startup. */ }
        if (!page) await sleep(20);
      }
      if (!page) throw new Error("No CDP target");
      const webview_ms = performance.now() - start;
      ws = new WebSocket(page.webSocketDebuggerUrl);
      await once(ws, "open");
      let sequence = 0;
      const pending = new Map();
      ws.addEventListener("message", ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
      });
      const evaluate = (expression) => new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => reject(new Error("CDP evaluation timed out")), 30000);
        pending.set(id, (message) => {
          clearTimeout(timer);
          const error = message.error ?? message.result?.exceptionDetails;
          if (error) reject(new Error(JSON.stringify(error)));
          else resolve(message.result?.result?.value);
        });
        ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: {
          expression, awaitPromise: true, returnByValue: true,
        } }));
      });
      let body_ms;
      let visible_ms;
      let snapshot;
      while (performance.now() < deadline) {
        snapshot = await evaluate(`(async () => {
          const body = document.querySelector('article.markdown-body');
          const invoke = window.__TAURI_INTERNALS__?.invoke;
          return { body: !!body?.childElementCount,
            visible: invoke ? await invoke('plugin:window|is_visible', { label: 'main' }) : false,
            fonts: document.fonts.status, title: document.querySelector('h1.document-title')?.title };
        })()`);
        if (snapshot.body && body_ms === undefined) body_ms = performance.now() - start;
        if (snapshot.visible && visible_ms === undefined) visible_ms = performance.now() - start;
        if (snapshot.body && snapshot.visible && snapshot.fonts === "loaded") break;
        await sleep(10);
      }
      if (!snapshot?.body || !snapshot.visible || snapshot.fonts !== "loaded") throw new Error("Incomplete startup");
      const detail = await evaluate(`(async () => {
        await document.fonts.ready;
        const images = [...document.querySelectorAll('article img')];
        await Promise.all(images.map(image => image.decode().catch(() => {})));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { entry: document.querySelector('script[type="module"]').getAttribute('src'),
          blocks: document.querySelector('article').childElementCount,
          navigation: performance.getEntriesByType('navigation')[0]?.toJSON(),
          resources: performance.getEntriesByType('resource').map(r => ({ name: r.name.split('/').pop(), start: r.startTime, end: r.responseEnd, duration: r.duration })) };
      })()`);
      const complete_ms = performance.now() - start;
      const result = { run: run + 1, webview_ms, body_ms, visible_ms, complete_ms, ...detail };
      samples.push(result);
      console.log(JSON.stringify(result));
    } finally {
      ws?.close();
      if (child.exitCode === null) child.kill();
      await exited;
      await sleep(250);
    }
  }
  const median = (key) => [...samples].sort((a, b) => a[key] - b[key])[Math.floor(samples.length / 2)][key];
  console.log(JSON.stringify({ summary: true, runs, file, median_webview_ms: median("webview_ms"),
    median_body_ms: median("body_ms"), median_visible_ms: median("visible_ms"), median_complete_ms: median("complete_ms") }));
} finally {
  if (backup) fs.writeFileSync(settings, backup);
  else if (fs.existsSync(settings)) fs.unlinkSync(settings);
  if (positionsBackup) fs.writeFileSync(positions, positionsBackup);
  else if (fs.existsSync(positions)) fs.unlinkSync(positions);
}
