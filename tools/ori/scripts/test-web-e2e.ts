import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";

const commands = [
  ...(existsSync(chromium.executablePath()) ? [] : [["bunx", "playwright", "install", "chromium", "--only-shell"]]),
  ["bunx", "playwright", "test", "-c", "playwright.config.ts"],
];
for (const command of commands) {
  const child = Bun.spawn(command, { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  const code = await child.exited;
  if (code !== 0) process.exit(code);
}
