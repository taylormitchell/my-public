import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** The behavior docs' structure, linted by scripts/behavior-docs.test.ts. */
export const ROOT = resolve(import.meta.dir, "../design/behavior");
const LAYERS = ["foundations", "patterns", "features"] as const;

export const SECTIONS = ["TUI", "Web", "Web desktop", "Web phone", "iOS", "macOS"];

export type Doc = { path: string; text: string };

export function contractDocs(): Doc[] {
  return LAYERS.flatMap((layer) =>
    readdirSync(join(ROOT, layer)).filter((name) => name.endsWith(".md")).sort().map((name) => {
      const path = join(ROOT, layer, name);
      return { path, text: readFileSync(path, "utf8") };
    }),
  );
}

/** Splits a document into its `## ` sections, keyed by heading. */
export function sections(text: string): Array<{ heading: string; body: string }> {
  const parts = text.split(/^## /m);
  return parts.slice(1).map((part) => {
    const newline = part.indexOf("\n");
    return { heading: part.slice(0, newline).trim(), body: part.slice(newline + 1) };
  });
}

/** The platform adaptations the code declares: each `PA-nn:` comment in a client or in `ori-view` states one difference between clients and its platform reason. */
export function declaredAdaptations(): Set<string> {
  const src = join(ROOT, "../../src");
  const core = join(ROOT, "../../core");
  const found = Bun.spawnSync(["grep", "-rEoh", "--include=*.ts", "--include=*.tsx", "--include=*.rs", "--include=*.swift", "--include=*.css", "--exclude-dir=node_modules", "--exclude-dir=target", "--exclude-dir=dist", "PA-[0-9]+:", src, core]).stdout.toString();
  return new Set([...found.matchAll(/(PA-\d+):/g)].map((match) => match[1]!));
}
