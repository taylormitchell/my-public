// Retired 2026-12-19 with the Mac parity job. `src/desktop/package.json` still calls `--install` after each app build; that removes the launchd agent com.taylor.ori-parity if it is there. Delete this file with that call.
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const plist = join(homedir(), "Library/LaunchAgents/com.taylor.ori-parity.plist");
if (process.platform === "darwin" && existsSync(plist)) {
  Bun.spawnSync(["launchctl", "bootout", `gui/${process.getuid!()}/com.taylor.ori-parity`]);
  rmSync(plist);
}
