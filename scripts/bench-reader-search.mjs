// Release WebView2 search-to-paint benchmark. Run with no other Vellum instances:
// node scripts/bench-reader-search.mjs [path-to-vellum.exe] [250|1000]
// Two warmups, nine measured query changes; restores the app's settings afterward.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.resolve(process.argv[2] ?? path.join(root, "src-tauri/target/release/vellum.exe"));
if (process.platform !== "win32") throw new Error("This benchmark requires Windows WebView2");
if (!existsSync(exe)) throw new Error(`Executable does not exist: ${exe}`);
const processes = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
const names = new Set(["vellum.exe", path.basename(exe).toLowerCase()]);
if (processes.split(/\r?\n/).some((line) => names.has(line.split('"')[1]?.toLowerCase()))) {
  throw new Error("Close other Vellum instances before benchmarking");
}
const count = Number(process.argv[3] ?? 1000);
if (![250, 1000].includes(count)) throw new Error("Use a fixture size of 250 or 1000");
const output = path.join(root, "outputs");
mkdirSync(output, { recursive: true });
const fixture = path.join(output, `reader-search-${count}.md`);
writeFileSync(fixture, Array.from({ length: count }, (_, index) =>
  `## Section ${index}\n\n素笺性能测量：**中文正文** mixed Markdown with alpha and beta words.\n\n`
).join(""));
const settings = path.join(process.env.APPDATA, "local.vellum", "settings.json");
const backup = existsSync(settings) ? readFileSync(settings) : null;
const positions = path.join(path.dirname(settings), "scroll-positions.json");
const positionsBackup = existsSync(positions) ? readFileSync(positions) : null;
mkdirSync(path.dirname(settings), { recursive: true });
writeFileSync(settings, JSON.stringify({ ...JSON.parse(backup?.toString() ?? "{}"), autoCheckUpdates: false }));
const port = 9224;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const child = spawn(exe, [fixture], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore", windowsHide: true,
});
const exited = once(child, "exit");
// Attach rejection handling immediately, including a failed process launch.
void exited.catch(() => {});
child.on("error", (error) => { console.error(error); });
let ws;
try {
  let page;
  const deadline = Date.now() + 30000;
  while (!page && Date.now() < deadline) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1000),
      })).json();
      page = pages.find((target) => target.type === "page" && target.url.includes("tauri.localhost"));
    } catch { /* WebView is still starting. */ }
    if (!page) await sleep(100);
  }
  if (!page) throw new Error("No release WebView target within 30 seconds");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await once(ws, "open");
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 30000);
    pending.set(id, (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  while (Date.now() < deadline) {
    if (await evaluate(`document.querySelectorAll('article h2').length === ${count}`)) break;
    await sleep(100);
  }
  if (!await evaluate(`document.querySelectorAll('article h2').length === ${count}`)) {
    throw new Error("Fixture did not render");
  }
  // Let font loading, startup position restoration, and window reveal settle.
  await evaluate("document.fonts.ready.then(() => true)");
  await sleep(1500);
  const result = await evaluate(`(async () => {
    const input = document.querySelector('input[aria-label="搜索文档内容"]');
    if (!input) throw new Error('Document search input missing');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const samples = [];
    for (let index = 0; index < 11; index++) {
      const query = index % 2 ? 'alpha' : 'beta';
      const start = performance.now();
      setter.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      while (true) {
        await new Promise(requestAnimationFrame);
        const marks = document.querySelectorAll('mark.search-match');
        if (marks.length === ${count} && marks[0].textContent === query) break;
        if (performance.now() - start > 10000) throw new Error('Query did not commit: ' + query);
      }
      await new Promise(requestAnimationFrame);
      if (index >= 2) samples.push(performance.now() - start);
    }
    return { samples_ms: samples, marks: document.querySelectorAll('mark.search-match').length,
      entry: document.querySelector('script[type="module"]').getAttribute('src'),
      userAgent: navigator.userAgent };
  })()`);
  await send("HeapProfiler.collectGarbage", {});
  const heap = await send("Runtime.getHeapUsage", {});
  const ordered = [...result.samples_ms].sort((a, b) => a - b);
  console.log(JSON.stringify({ fixture: count, median_ms: ordered[4], heap_used_bytes: heap.usedSize, ...result }));
} finally {
  ws?.close();
  if (child.exitCode === null) child.kill();
  await exited;
  if (backup) writeFileSync(settings, backup);
  else if (existsSync(settings)) unlinkSync(settings);
  if (positionsBackup) writeFileSync(positions, positionsBackup);
  else if (existsSync(positions)) unlinkSync(positions);
}
