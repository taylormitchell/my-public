import { join } from "node:path";

const WASM = join(import.meta.dir, "../client/view-wasm/ori_view_bg.wasm");
const NODE = join(import.meta.dir, "../client/view-wasm/node.ts");

/** A Bun.build plugin that bakes the `ori-view` wasm into a bundle as base64, so the bundle runs with no files beside it. */
export const inlineViewWasm: Bun.BunPlugin = {
  name: "ori-inline-view-wasm",
  setup(build) {
    build.onLoad({ filter: /view-wasm[\\/]node\.ts$/ }, async ({ path }: { path: string }) => {
      if (path !== NODE) return undefined;
      const base64 = Buffer.from(await Bun.file(WASM).arrayBuffer()).toString("base64");
      return { contents: `export const viewWasmBytes = () => Uint8Array.from(Buffer.from(${JSON.stringify(base64)}, "base64"));`, loader: "js" };
    });
  },
};
