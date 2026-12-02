import { spawnSync } from "node:child_process";
import { WEB_BUILD } from "./server";

export default function buildWebClient(): void {
  const build = spawnSync("bunx", ["vite", "build", "--config", "vite.config.ts", "--outDir", WEB_BUILD, "--emptyOutDir", "--logLevel", "warn"], { encoding: "utf8" });
  if (build.status !== 0) throw new Error(`Web build failed\n${build.stdout}\n${build.stderr}`);
}
