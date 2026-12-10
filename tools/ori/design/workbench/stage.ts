import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dir;
const ori = join(here, "../..");

export const STATIC_DIRECTORY = join(here, "dist");

/** Ori web's stylesheet, from Ori's own build when it is current and else from a build of the sources here. */
async function webStylesheet(): Promise<string> {
  const newest = async (dir: string): Promise<number> => {
    let max = 0;
    for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
      if (entry.isFile()) max = Math.max(max, (await stat(join(entry.parentPath, entry.name))).mtimeMs);
    }
    return max;
  };
  const source = Math.max(...(await Promise.all(["src/web", "src/client", "src/shared"].map((dir) => newest(join(ori, dir))))));
  let root = join(ori, "dist/web");
  const built = await stat(join(root, "index.html")).then((s) => s.mtimeMs, () => 0);
  if (built < source) {
    root = join(ori, ".e2e/workbench-web");
    console.log("building Ori web for its stylesheet…");
    const build = Bun.spawnSync(["bun", "x", "vite", "build", "--config", "vite.config.ts", "--outDir", root, "--emptyOutDir"], { cwd: ori, stdout: "ignore", stderr: "inherit" });
    if (build.exitCode !== 0) throw new Error("Ori web build failed");
  }
  const href = (await Bun.file(join(root, "index.html")).text()).match(/<link rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  if (!href) throw new Error("Ori web's index.html has no stylesheet");
  return join(root, href);
}

/** The page, the skins, the wasm view, the component catalogue and Ori web's stylesheet, as one static folder. */
export async function stageStatic(): Promise<string> {
  await rm(STATIC_DIRECTORY, { recursive: true, force: true });
  await mkdir(STATIC_DIRECTORY, { recursive: true });
  await cp(join(here, "public"), STATIC_DIRECTORY, { recursive: true });
  await cp(join(here, "components.json"), join(STATIC_DIRECTORY, "components.json"));
  for (const file of ["ori_view.js", "ori_view_bg.wasm"]) await cp(join(ori, "src/client/view-wasm", file), join(STATIC_DIRECTORY, file));
  await cp(await webStylesheet(), join(STATIC_DIRECTORY, "web.css"));
  return STATIC_DIRECTORY;
}
