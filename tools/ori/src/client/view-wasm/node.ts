/** The wasm bytes in Bun and Node, read from the file beside this one, or undefined in a browser. The standalone and Node CLI builds replace this module with the bytes inlined (`src/standalone/inline-view-wasm.ts`). */
export function viewWasmBytes(): Uint8Array | undefined {
  const fs = (globalThis as { process?: { getBuiltinModule?: (name: string) => unknown } }).process?.getBuiltinModule?.("node:fs") as { readFileSync(path: URL): Uint8Array } | undefined;
  return fs?.readFileSync(new URL("./ori_view_bg.wasm", import.meta.url));
}
