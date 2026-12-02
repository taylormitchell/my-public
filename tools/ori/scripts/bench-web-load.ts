// Times the web app's initial load as a phone sees it, against a copy of a real workspace. See docs/ARCHITECTURE.md, "Interaction latency".
//
//   bun scripts/bench-workspace.ts prepare ~/my /tmp/ori-bench     (once; the same copy bench-workspace uses)
//   bun scripts/bench-web-load.ts /tmp/ori-bench [runs] [path,path] [--no-build] [--waterfall] [--cpu=4] [--rtt=40] [--web=<built dist/web dirs, comma separated, to serve instead of this tree's; several are compared run by run>]
//
// It copies the prepared seed to <dir>/work-web, serves the production build over that copy through a proxy that
// compresses like nginx does, and loads each path in Chromium at iPhone 13 size with CPU throttling (4x unless --cpu), 10 Mbps
// down and 40 ms RTT (--rtt). Cold runs follow a visit with the HTTP cache cleared, so local storage is kept as on a phone; warm runs reload with the cache the cold run filled.
// Times are milliseconds from the start of navigation; "server" is the time the API took before the proxy
// compressed its answer.
import { chromium, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const [directoryArg, runsArg, pathsArg] = args.filter((arg) => !arg.startsWith("--"));
const directory = resolve(directoryArg ?? "");
if (!existsSync(join(directory, "ori-bench-copy"))) throw new Error("Usage: bench-web-load.ts <dir made by bench-workspace prepare> [runs] [paths] [--no-build] [--waterfall] [--cpu=4] [--rtt=40] [--web=dir,dir]");
const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const runs = Number(runsArg ?? 5);
const cpuRate = Number(option("cpu") ?? 4);
const rtt = Number(option("rtt") ?? 40);
const paths = (pathsArg ?? "views/today,drawer,").split(",");
const ORI = resolve(import.meta.dir, "..");
const root = join(directory, "work-web");
const webOption = (option("web") ?? join(ORI, "dist/web")).split(",");
const webRoots = webOption.map((dir) => resolve(dir));
const sh = (command: string[], cwd: string) => {
  const result = Bun.spawnSync(command, { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")}: ${result.stderr.toString()}`);
};

sh(["rsync", "-a", "--delete", `${join(directory, "seed")}/`, `${root}/`], directory);
sh(["git", "status", "--porcelain"], root);
if (!flags.has("--no-build") && !option("web")) sh(["bun", "run", "build:web"], ORI);

const compare = webRoots.length > 1;
let servers = 0;

// One API process and one proxy per build, all over the same workspace copy.
async function serve(webRoot: string) {
  const apiPort = 30_000 + ((process.pid + servers++ * 2) % 10_000);
  const proxyPort = apiPort + 10_000;
  const api = Bun.spawn(["bun", "src/server/standalone.ts"], {
    cwd: ORI,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(apiPort), ORI_ROOT: root, ORI_WEB_ROOT: webRoot },
    stdout: "ignore",
    stderr: "inherit",
  });
  for (const deadline = Date.now() + 30_000; Date.now() < deadline; await Bun.sleep(50)) {
    if (await fetch(`http://127.0.0.1:${apiPort}/api/health`).then((response) => response.ok, () => false)) break;
  }

  // nginx compresses /assets/ text and /api/ JSON over 1 KB, and nothing else (tools/app-server/src/nginx/app-locations.conf).
  const proxy = Bun.serve({
    port: proxyPort,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const started = performance.now();
      const origin = await fetch(`http://127.0.0.1:${apiPort}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer(),
        redirect: "manual",
      });
      const body = new Uint8Array(await origin.arrayBuffer());
      const took = performance.now() - started;
      const type = origin.headers.get("content-type") ?? "";
      const compress = url.pathname.startsWith("/assets/") ? /javascript|css|json|svg/.test(type) : url.pathname.startsWith("/api/") && type.includes("json") && body.length >= 1024;
      const headers = new Headers(origin.headers);
      headers.delete("content-length");
      headers.delete("content-encoding");
      headers.set("x-origin-ms", took.toFixed(1));
      headers.set("x-raw-bytes", String(body.length));
      if (compress) headers.set("content-encoding", "gzip");
      return new Response(compress ? gzipSync(body, { level: 6 }) : body, { status: origin.status, headers });
    },
  });
  return { base: `http://127.0.0.1:${proxyPort}`, stop: () => { proxy.stop(true); api.kill(); } };
}

type Call = { method: string; url: string; start: number; end: number; originMs: number; rawBytes: number; wireBytes: number; type: string };
type Run = {
  ttfb: number; fcp: number; rows: number; quiet: number; settled: number;
  requests: number; wireBytes: number; jsBytes: number; longTasks: number; longTaskMs: number;
  script: number; task: number; layout: number; calls: Call[];
};

const browser = await chromium.launch({ args: ["--disable-gpu"] });
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"]!;

async function load(context: Awaited<ReturnType<typeof browser.newContext>>, base: string, path: string, clearCache = false): Promise<Run> {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (clearCache) await cdp.send("Network.clearBrowserCache");
  await cdp.send("Performance.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: rtt, downloadThroughput: 10_000_000 / 8, uploadThroughput: 5_000_000 / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  const started = new Map<string, Call>();
  const calls: Call[] = [];
  let first = Infinity;
  cdp.on("Network.requestWillBeSent", (event) => {
    first = Math.min(first, event.timestamp);
    started.set(event.requestId, { method: event.request.method, url: new URL(event.request.url).pathname, start: event.timestamp, end: 0, originMs: 0, rawBytes: 0, wireBytes: 0, type: event.type ?? "" });
  });
  cdp.on("Network.responseReceived", (event) => {
    const call = started.get(event.requestId);
    if (!call) return;
    call.originMs = Number(event.response.headers["x-origin-ms"] ?? 0);
    call.rawBytes = Number(event.response.headers["x-raw-bytes"] ?? 0);
  });
  cdp.on("Network.loadingFinished", (event) => {
    const call = started.get(event.requestId);
    if (!call) return;
    call.end = event.timestamp;
    call.wireBytes = event.encodedDataLength;
    calls.push(call);
  });
  await page.addInitScript(() => {
    const state = { rows: 0, tasks: [] as [number, number][] };
    Object.assign(window, { oriLoad: state });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.tasks.push([entry.startTime, entry.startTime + entry.duration]);
    }).observe({ type: "longtask", buffered: true });
    const watch = new MutationObserver(() => {
      if (!state.rows && document.querySelector("[data-row-key]")) {
        state.rows = performance.now();
        watch.disconnect();
      }
    });
    document.addEventListener("DOMContentLoaded", () => watch.observe(document.body, { childList: true, subtree: true }));
  });
  const navigationStart = performance.now();
  await page.goto(`${base}/${path}`, { waitUntil: "commit" });
  await page.waitForFunction(() => (window as unknown as { oriLoad: { rows: number } }).oriLoad?.rows > 0, undefined, { timeout: 60_000 });
  const rowsMetrics = await cdp.send("Performance.getMetrics");
  await page.waitForTimeout(2_500);
  const result = await page.evaluate(() => {
    const state = (window as unknown as { oriLoad: { rows: number; tasks: [number, number][] } }).oriLoad;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
    return { ttfb: navigation.responseStart, fcp, rows: state.rows, tasks: state.tasks };
  });
  const metric = (name: string) => (rowsMetrics.metrics.find((entry) => entry.name === name)?.value ?? 0) * 1000;
  const tasksBeforeRows = result.tasks.filter(([start]) => start <= result.rows);
  const quiet = tasksBeforeRows.length ? Math.max(result.rows, ...tasksBeforeRows.map(([, end]) => end)) : result.rows;
  const relative = (timestamp: number) => (timestamp - first) * 1000;
  await page.close();
  void navigationStart;
  const finished = calls.filter((call) => call.end);
  return {
    ttfb: result.ttfb, fcp: result.fcp, rows: result.rows, quiet,
    settled: Math.max(...finished.map((call) => relative(call.end))),
    requests: finished.length,
    wireBytes: finished.reduce((sum, call) => sum + call.wireBytes, 0),
    jsBytes: finished.filter((call) => call.url.endsWith(".js")).reduce((sum, call) => sum + call.wireBytes, 0),
    longTasks: result.tasks.length,
    longTaskMs: result.tasks.reduce((sum, [start, end]) => sum + end - start, 0),
    script: metric("ScriptDuration"), task: metric("TaskDuration"), layout: metric("LayoutDuration") + metric("RecalcStyleDuration"),
    calls: finished.map((call) => ({ ...call, start: relative(call.start), end: relative(call.end) })).sort((a, b) => a.start - b.start),
  };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)}KB`;
const row = (label: string, results: Run[]) => {
  const m = (pick: (run: Run) => number) => Math.round(median(results.map(pick)));
  return `${label.padEnd(34)} ttfb ${String(m((r) => r.ttfb)).padStart(5)}  fcp ${String(m((r) => r.fcp)).padStart(5)}  rows ${String(m((r) => r.rows)).padStart(5)}  quiet ${String(m((r) => r.quiet)).padStart(5)}  settled ${String(m((r) => r.settled)).padStart(5)}  req ${String(m((r) => r.requests)).padStart(3)}  wire ${kb(median(results.map((r) => r.wireBytes))).padStart(6)}  js ${kb(median(results.map((r) => r.jsBytes))).padStart(6)}  longtasks ${String(m((r) => r.longTasks)).padStart(2)}/${String(m((r) => r.longTaskMs)).padStart(4)}ms  script ${String(m((r) => r.script)).padStart(5)}  task ${String(m((r) => r.task)).padStart(5)}  layout ${String(m((r) => r.layout)).padStart(4)}`;
};

const built = await Promise.all(webRoots.map(async (webRoot, index) => ({ label: webOption[index]!, ...await serve(webRoot) })));
try {
  // A first load of each path warms the server's caches, as a long-running server would have.
  const warmup = await browser.newContext(phone);
  for (const path of paths) for (const variant of built) await load(warmup, variant.base, path);
  await warmup.close();

  for (const path of paths) {
    const cold = built.map((): Run[] => []);
    const warm = built.map((): Run[] => []);
    for (let index = 0; index < runs; index++) {
      for (const [number, variant] of built.entries()) {
        // Local storage keeps what the last visit saved, as on a phone; only the HTTP cache is empty.
        const context = await browser.newContext(phone);
        await load(context, variant.base, path);
        cold[number]!.push(await load(context, variant.base, path, true));
        warm[number]!.push(await load(context, variant.base, path));
        await context.close();
      }
    }
    console.log(`\n/${path}`);
    for (const [number, variant] of built.entries()) {
      console.log(row(compare ? `cold ${variant.label}` : "cold", cold[number]!));
      console.log(row(compare ? `warm ${variant.label}` : "warm", warm[number]!));
    }
    const apiCalls = new Map<string, number[]>();
    for (const call of cold[0]!.flatMap((run) => run.calls).filter((call) => call.url.startsWith("/api/"))) {
      const key = `${call.method} ${call.url}`;
      apiCalls.set(key, [...(apiCalls.get(key) ?? []), call.originMs]);
    }
    for (const [number, variant] of built.entries()) {
      const sample = cold[number]!.at(-1)!;
      if (number === 0) {
        for (const [key, times] of apiCalls) {
          const call = sample.calls.find((candidate) => `${candidate.method} ${candidate.url}` === key);
          console.log(`  server ${String(Math.round(median(times))).padStart(4)}ms  ${key}  ${kb(call?.rawBytes ?? 0)} raw ${kb(call?.wireBytes ?? 0)} wire`);
        }
      }
      if (flags.has("--waterfall")) {
        console.log(`  waterfall of the last cold run, ${variant.label}`);
        for (const call of sample.calls) console.log(`  ${String(Math.round(call.start)).padStart(5)} -> ${String(Math.round(call.end)).padStart(5)}  ${call.method} ${call.url}  ${kb(call.wireBytes)}`);
      }
    }
  }
} finally {
  await browser.close();
  for (const variant of built) variant.stop();
}
