// Opens the workbench through its tailnet URL in headless Chromium and reports console errors, failed requests and what each skin drew.
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "https://my-pc.tailc0f1bc.ts.net:8455/";
const host = new URL(url).hostname;
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${host} 100.123.123.45`] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log(`console.${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => console.log(`pageerror: ${String(e).slice(0, 400)}`));
  page.on("requestfailed", (r) => console.log(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) console.log(`http ${r.status()}: ${r.url()}`); });
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(3000);
  console.log("skins:", await page.locator("#skins").innerText().catch(() => "?"));
  console.log("stage children:", await page.locator("#stage > *").count());
  console.log("components drawn:", await page.locator("[data-component]").count());
  console.log("frames:", await page.evaluate(() => Array.from(document.querySelectorAll("#stage *")).filter((e) => e.shadowRoot || e.tagName === "IFRAME").length));
  await page.screenshot({ path: process.argv[3] ?? "/tmp/claude-1000/wb.png" });
} finally { await browser.close(); }
