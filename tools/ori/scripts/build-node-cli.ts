import { copyFileSync, existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inlineViewWasm } from "../src/standalone/inline-view-wasm";

const root = join(import.meta.dir, "..");
const { values } = parseArgs({
  options: {
    outfile: { type: "string", default: join(root, "dist/ori-node.mjs") },
    metafile: { type: "boolean", default: false },
  },
});
const outfile = resolve(values.outfile!);

const result = await Bun.build({
  entrypoints: [join(root, "src/cli/main.ts")],
  outdir: dirname(outfile),
  naming: basename(outfile),
  target: "node",
  format: "esm",
  minify: true,
  plugins: [inlineViewWasm],
  conditions: ["ori-headless", "production"],
  define: { "process.env.NODE_ENV": '"production"' },
  banner: [
    "#!/usr/bin/env node",
    'import { createRequire as __oriCreateRequire } from "node:module";',
    "const require = __oriCreateRequire(import.meta.url);",
  ].join("\n"),
  metafile: values.metafile,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
if (values.metafile && result.metafile) {
  await Bun.write(`${outfile.replace(/\.m?js$/, "")}.meta.json`, JSON.stringify(result.metafile));
}
for (const output of result.outputs) console.log(output.path, output.size);
// The bundle runs Ori's Rust engine, which it loads from beside itself.
const native = join(root, "core/dist/ori-node.node");
if (!existsSync(native)) {
  console.error(`Missing ${native}; run \`bun core/scripts/build-node.ts\` first`);
  process.exit(1);
}
copyFileSync(native, join(dirname(outfile), "ori-node.node"));
