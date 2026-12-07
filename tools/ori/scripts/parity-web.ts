// Web desktop's expect trees and web desktop's and web phone's drawn components (design/parity/README.md), checked against the
// checked-in files; a stage of `bun run test` (scripts/test.ts), exiting 1 on a difference. The macOS app and iOS are checked on the
// Mac (scripts/parity-mac.ts, scripts/parity.test.ts).
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { webStoryDrawn, type Drawn } from "./parity-components";
import { ori, stories } from "./parity-lib";
import { expectedPath, treeDiff, webDesktop } from "./parity-trees";


/** Sorted keys, so two manifests compare by content. */
const canonical = (value: unknown): string => JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v), 2);

type Check = { name: string; run: () => Promise<string> };

// States the web moves between rows as focus moves, so whether a render catches them is timing (as in parity-trees.ts).
const TRANSIENT = ["Focus", "Action target"];

const web = mkdtempSync(join(tmpdir(), "ori-parity-web-"));
const build = Bun.spawnSync(["bunx", "vite", "build", "--config", "vite.config.ts", "--outDir", web, "--emptyOutDir", "--logLevel", "warn"], { cwd: ori, stdout: "pipe", stderr: "pipe" });
if (build.exitCode !== 0) throw new Error(`web build failed\n${build.stdout}${build.stderr}`);
const lookEnv = { ORI_LOOK_WEB: web };
const browser: Browser = await chromium.launch();
try {
  const shared = { browser, lookEnv };
  const checks: Check[] = [];
  for (const story of stories.filter((s) => existsSync(join(ori, expectedPath("web-desktop", s.id))))) {
    checks.push({ name: `web-desktop tree:${story.id}`, run: async () => treeDiff("web-desktop", story.id, await webDesktop(story, shared)) ?? "" });
  }
  for (const client of ["web-desktop", "web-phone"] as const) {
    const manifest: Record<string, Drawn> = JSON.parse(readFileSync(join(ori, `design/parity/drawn/${client}.json`), "utf8")).stories;
    for (const id of Object.keys(manifest).filter((id) => !stories.some((s) => s.id === id))) checks.push({ name: `${client} components:${id}`, run: async () => `design/parity/drawn/${client}.json has story ${id}, which stories.json does not` });
    for (const story of stories) checks.push({ name: `${client} components:${story.id}`, run: async () => drawnDiff(manifest[story.id], await webStoryDrawn(browser, story, client === "web-phone", lookEnv)) });
  }
  const failed = await pool(checks, 6);
  // A render can miss its settle time on a loaded machine, so a diff has to repeat, one at a time, to count.
  const repeated: [string, string][] = [];
  for (const [check] of failed) {
    const diff = await check.run();
    if (diff) repeated.push([check.name, diff]);
  }
  if (repeated.length) {
    process.exitCode = 1;
    console.log([
      ...repeated.map(([name, diff]) => `${name}:\n${diff}`),
      "",
      "A tree diff means web changed what a story shows. If the change is intended, promote it with `bun run build:web && bun scripts/parity-trees.ts <story> --client web-desktop --promote`; the macOS app must then follow, or the difference gets a mask with a todo (design/AGENTS.md).",
      "A components diff means design/parity/drawn/ no longer matches web: run `bun run build:web && bun scripts/parity-components.ts web && bun scripts/parity-components.ts report`, then read design/parity/components.md for cells the macOS app and iOS now miss.",
    ].join("\n"));
  } else {
    console.log(`web desktop's ${checks.filter((c) => c.name.includes(" tree:")).length} trees and both web clients' components match`);
  }
} finally {
  await browser.close();
  rmSync(web, { recursive: true, force: true });
}

function drawnDiff(expected: Drawn | undefined, drawn: Drawn): string {
  if (!expected) return "not in the manifest";
  const settled = (d: Drawn) => Object.fromEntries(Object.entries(d).filter(([name]) => !TRANSIENT.includes(name)));
  [expected, drawn] = [settled(expected), settled(drawn)];
  const actual = drawn;
  if (canonical(expected) === canonical(actual)) return "";
  const lines: string[] = [];
  for (const name of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
    const [was, now] = [expected[name], actual[name]];
    if (!was) { lines.push(`+ ${name} ${canonical(now)}`); continue; }
    if (!now) { lines.push(`- ${name}`); continue; }
    if (canonical(was) !== canonical(now)) lines.push(`~ ${name}: ${canonical(was).replace(/\s+/g, " ")} -> ${canonical(now).replace(/\s+/g, " ")}`);
  }
  return lines.join("\n");
}

/** Runs the checks `size` at a time and returns those that found a difference. */
async function pool(checks: Check[], size: number): Promise<[Check, string][]> {
  const failed: [Check, string][] = [];
  const queue = [...checks];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let check = queue.shift(); check; check = queue.shift()) {
      const diff = await check.run().catch((error: Error) => `error: ${error.message}`);
      if (diff) failed.push([check, diff]);
    }
  }));
  return failed;
}
