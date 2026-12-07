// The native parity verdict (design/consistency.md 5.1): the Mac runs the checks Linux cannot (scripts/parity-mac.ts) and writes
// design/parity/report.json; scripts/parity.test.ts reads it in `bun run test` on any host. Shared by both: where the report
// lives, its shape, and the inputs a verdict covers, hashed so the Mac skips a run when nothing changed and Linux can tell a
// verdict that no longer describes the code.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const ori = join(import.meta.dir, "..");
export const REPORT = "design/parity/report.json";

export type Status = "ok" | "diff" | "error";
/** `subject` is `tree:<story>` for a story's expect tree, or `cargo-tests` for the desktop's own suite. */
export type Result = { client: "desktop" | "web-desktop" | "ios"; subject: string; status: Status; diff?: string; error?: string };
export type Run = { ranAt: string; host: string; changeset: number | null; commit: string | null; inputs: string; results: Result[] };
/** `native` runs after each Mac app build: the desktop's tests and the macOS app's and web desktop's trees. `ios` runs daily. */
export type Report = { native?: Run; ios?: Run };
export type Section = keyof Report;

const shared = ["core/ori-view", "core/ori-data", "core/ori-store", "design/parity/stories.json", "design/workbench/components.json", "scripts/parity-lib.ts", "scripts/parity-trees.ts", "scripts/parity-mac.ts"];

/** What each section's verdict depends on. */
export const INPUTS: Record<Section, string[]> = {
  native: [...shared, "core/ori-host", "src/desktop", "src/web", "src/client", "design/parity/trees/desktop"],
  ios: [...shared, "core/ori-ffi", "src/ios/app/Sources", "src/ios/app/Shared", "src/ios/app/UITests", "design/parity/trees/ios"],
};

/** How long a verdict may lag its inputs before the check calls it stale: the native run follows every landing, iOS runs daily. */
export const STALE_AFTER_HOURS: Record<Section, number> = { native: 24, ios: 48 };

// Build output and host-only files, which differ between hosts and are not inputs.
const SKIP = new Set(["node_modules", "target", "dist", "build", ".e2e"]);

function files(path: string): string[] {
  const full = join(ori, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [path];
  return readdirSync(full).filter((name) => !name.startsWith(".") && !SKIP.has(name)).sort().flatMap((name) => files(`${path}/${name}`));
}

/** A hash of the section's input files, the same on every host that has the same files. */
export function inputsHash(section: Section): string {
  const hash = createHash("sha256");
  for (const file of INPUTS[section].flatMap(files)) hash.update(`${file}\0`).update(readFileSync(join(ori, file))).update("\0");
  return hash.digest("hex").slice(0, 16);
}

export function readReport(): Report {
  const path = join(ori, REPORT);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

type Exception = { subject: string | string[]; client: string; pa?: string; todo?: string };

/** The `parity-exceptions.json` entries that mask a verdict: a PA row or a todo for a known tree diff. */
export function masks(): Exception[] {
  const entries: Exception[] = JSON.parse(readFileSync(join(ori, "design/behavior/parity-exceptions.json"), "utf8")).exceptions;
  return entries.filter((entry) => [entry.subject].flat().some((subject) => subject.startsWith("tree:") || subject === "cargo-tests"));
}

export const maskFor = (result: Result, entries = masks()) => entries.find((entry) => entry.client === result.client && [entry.subject].flat().includes(result.subject));
