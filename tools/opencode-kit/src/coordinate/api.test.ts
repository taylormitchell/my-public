import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { api, openCodeCommand, transport } from "./api";
import { ObservationError } from "./monitor";

const testCapture = process.platform === "darwin" ? test : test.skip;

testCapture("private CLI capture keeps oversized projection pages/cursors complete and diagnostics omit response data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "worker-monitor-api-test-"));
  const bin = join(directory, "bin");
  mkdirSync(bin);
  const executable = `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "service") console.log("http://fixture.invalid");
else {
  const path = args[2];
  if (path === "/malformed") process.stdout.write('{"private":"private-fixture-response');
  else if (path === "/bad-exit") { process.stderr.write("private-fixture-stderr"); process.exit(7); }
  else if (path === "/api-error") console.log(JSON.stringify({ _tag: "InvalidRequest", message: "private-fixture-response" }));
  else {
    const second = path.includes("cursor=");
    const data = Array.from({ length: 50 }, (_, i) => ({
      id: "msg_fixture_" + (second ? i + 50 : i), type: "assistant", time: { created: 1000 - i, completed: 2000 - i },
      content: i === 0 ? [{ type: "text", text: "large fixture payload ".repeat(200000) }] : [],
      ...(second && i === 49 ? { error: { type: "provider.invalid-request", message: "Invalid fixture request" } } : {}),
    }));
    process.stdout.write(JSON.stringify({ data, cursor: second ? {} : { next: "fixture-next-cursor" } }) + "\\n");
  }
  process.exit(0);
}
`;
  writeFileSync(join(bin, "opencode"), executable, { mode: 0o700 });
  const previousPath = process.env.PATH;
  process.env.PATH = `${bin}:${previousPath}`;
  try {
    const endpoint = "/api/session/ses_fixture/message?limit=50&type=assistant&order=desc";
    const original = Bun.spawn([...openCodeCommand(), "api", "GET", endpoint], { env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [partial, , originalExit] = await Promise.all([new Response(original.stdout).text(), new Response(original.stderr).text(), original.exited]);
    expect(originalExit).toBe(0);
    let originalJSONValid = true;
    try { JSON.parse(partial); } catch { originalJSONValid = false; }
    expect(originalJSONValid).toBe(false);
    const first = await transport().assistants("ses_fixture");
    const second = await transport().assistants("ses_fixture", first.next);
    expect(first.data).toHaveLength(50);
    expect(first.next).toBe("fixture-next-cursor");
    expect(second.data).toHaveLength(50);
    expect(second.data[49].error?.message).toBe("Invalid fixture request");
    for (const [path, stage] of [["/malformed", "json-parse"], ["/bad-exit", "cli-exit"], ["/api-error", "api-error"]]) {
      let failure: unknown;
      try { await api("GET", path); } catch (error) { failure = error; }
      expect(failure instanceof ObservationError).toBe(true);
      if (!(failure instanceof ObservationError)) throw new Error("Missing safe transport diagnostic");
      expect(failure.message).toContain(`stage=${stage}`);
      expect(failure.message).toContain(`API GET ${path}`);
      expect(failure.message).toContain("stdoutBytes=");
      expect(failure.message).not.toContain("private-fixture");
    }
  } finally {
    process.env.PATH = previousPath;
    rmSync(directory, { recursive: true, force: true });
  }
});
