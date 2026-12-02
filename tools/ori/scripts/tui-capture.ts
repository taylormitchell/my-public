import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveTerminalControlBinary } from "@kitlangton/terminal-control";

/**
 * Runs every TUI journey on a real terminal, one at a time, and renders each
 * recording to video for review under .e2e/terminal-control.
 */
const CAPTURE_ROOT = join(import.meta.dir, "..", ".e2e", "terminal-control");
await rm(CAPTURE_ROOT, { recursive: true, force: true });
await mkdir(CAPTURE_ROOT, { recursive: true });
const journeys = Bun.spawn(["bun", "test", "--timeout=120000", "src/tui/journeys"], {
  env: { ...process.env, ORI_E2E_CAPTURE: "1", ORI_STRICT_CRITICAL_PATH: "1" },
  stdout: "inherit",
  stderr: "inherit",
});
const code = await journeys.exited;
const names = (await readdir(CAPTURE_ROOT)).sort();
const binary = resolveTerminalControlBinary();
for (const name of names) {
  const directory = join(CAPTURE_ROOT, name);
  const child = Bun.spawn(
    [binary, "video", join(directory, "recording.termctrl"), "--fps", "20", "--tail-ms", "1200", "--out", join(directory, "video.mp4")],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await child.exited) !== 0) throw new Error(`Failed to render ${name}/video.mp4`);
}
await writeFile(join(CAPTURE_ROOT, "index.html"), captureIndex(names));
process.exit(code);

function captureIndex(names: string[]): string {
  const videos = names
    .map(
      (name) => `
        <article>
          <h2>${name.replace(/^\d+-/, "").replaceAll("-", " ")}</h2>
          <video controls preload="metadata" src="${name}/video.mp4"></video>
          <p><a href="${name}/screen.svg">Final screen</a> · <a href="${name}/screen.txt">Screen text</a></p>
        </article>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ori E2E captures</title>
    <style>
      :root { color-scheme: dark; font-family: system-ui, sans-serif; background: #111; color: #eee; }
      body { max-width: 1100px; margin: 0 auto; padding: 24px; }
      h1 { margin-bottom: 32px; }
      h2 { text-transform: capitalize; }
      article { margin-bottom: 48px; }
      video { display: block; width: 100%; background: #000; border: 1px solid #444; }
      a { color: #8cc8ff; }
    </style>
  </head>
  <body>
    <h1>Ori E2E captures</h1>${videos}
  </body>
</html>
`;
}
