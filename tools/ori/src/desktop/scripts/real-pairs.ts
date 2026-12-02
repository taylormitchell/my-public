// Real-data pairs: web desktop (Playwright, `?design=on`) and the native app (headless `--snap`) on a live workspace's
// server, read only, side by side per page. Run on the Mac from `tools/ori/src/desktop` with a release build:
// `bun scripts/real-pairs.ts <out dir> <name=page> ...` (LOOK_BASE defaults to https://ori.taylors.tech).
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const base = process.env.LOOK_BASE ?? "https://ori.taylors.tech";
const out = resolve(process.argv[2] ?? "shots/real");
const pages = process.argv.slice(3).map((arg) => arg.split("=") as [string, string]);
const [width, height] = [1100, 720];

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
for (const [name, route] of pages) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(`${base}/?design=on`);
  await page.goto(`${base}/${encodeURI(route)}`);
  await page.waitForSelector(".row", { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(2, height - 2);
  const webShot = join(out, `${name}.web.png`);
  await page.screenshot({ path: webShot });
  await context.close();

  const nativeShot = join(out, `${name}.native.png`);
  const native = Bun.spawnSync(["target/release/ori-desktop", "--snap", nativeShot, "--scene", "settled", "--size", `${width}x${height}`, "--scale", "2", "--theme", "light"], { env: { ...process.env, ORI_DESKTOP_WORKSPACE: `${base}/api`, ORI_DESKTOP_PAGE: route }, stdout: "pipe", stderr: "pipe" });
  if (native.exitCode !== 0) console.error(name, native.stderr.toString().slice(-2000));

  const pair = await browser.newPage({ viewport: { width: width * 2 + 24, height: height + 40 }, deviceScaleFactor: 1 });
  const image = async (path: string) => `data:image/png;base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")}`;
  await pair.setContent(`<body style="margin:0;background:#888;font:13px -apple-system;display:flex;gap:8px;padding:8px">
    <figure style="margin:0"><figcaption>web · ${name}</figcaption><img src="${await image(webShot)}" width="${width}"></figure>
    <figure style="margin:0"><figcaption>native · ${name}</figcaption><img src="${await image(nativeShot).catch(() => "")}" width="${width}"></figure></body>`);
  await pair.screenshot({ path: join(out, `${name}.png`) });
  await pair.close();
  console.log(join(out, `${name}.png`));
}
await browser.close();
