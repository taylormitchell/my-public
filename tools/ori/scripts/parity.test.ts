import { expect, test } from "bun:test";
import { INPUTS, REPORT, STALE_AFTER_HOURS, inputsHash, maskFor, masks, ori, readReport, type Section } from "./parity-verdict";

const MOVES = [
  "Two legal moves for each:",
  "- fix the client, so it draws what the expected tree says (on the Mac: `bun scripts/parity-trees.ts <story> --client desktop`, or `--client ios`);",
  '- or, when the difference is a platform adaptation or a known gap, mask it in design/behavior/parity-exceptions.json: `{ "subject": "tree:<story>", "client": "<client>", "pa": "PA-nn" }` citing a row of design/behavior/platform-adaptations.md, or `"todo": "tools/ori/todos/<todo>"` citing the todo that owns the fix.',
  "A web-desktop diff means web changed what a story shows: promote it with `bun scripts/parity-trees.ts <story> --client web-desktop --promote`, and the macOS app must follow or be masked (design/AGENTS.md).",
].join("\n");

test("the command matrix has no unexcepted gap, drift, or stale or invalid exception", () => {
  const run = Bun.spawnSync(["bun", "scripts/parity.ts", "--check"], { cwd: ori, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`bun scripts/parity.ts --check failed:\n${run.stdout}${run.stderr}`);
});

test(`the Mac's native parity verdict (${REPORT}) is current and has no unmasked diff or error`, () => {
  const report = readReport();
  const entries = masks();
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const section of Object.keys(INPUTS) as Section[]) {
    const run = report[section];
    if (!run) { problems.push(`No ${section} verdict. The Mac writes it: \`bun scripts/parity-mac.ts --force\` there.`); continue; }
    const hours = (Date.now() - Date.parse(run.ranAt)) / 3_600_000;
    if (hours > STALE_AFTER_HOURS[section] && run.inputs !== inputsHash(section)) {
      problems.push(`The ${section} verdict is stale: it ran ${hours.toFixed(0)} hours ago (${run.ranAt}, changeset ${run.changeset}) and its inputs have changed since. The Mac reruns it after each app build and every 30 minutes while awake (launchd com.taylor.ori-parity, log /tmp/ori-parity.log). When the Mac is up and it has not run, run \`bun scripts/parity-mac.ts\` there and read the log.`);
    }
    for (const result of run.results) {
      seen.add(`${result.client} ${result.subject}`);
      const mask = maskFor(result, entries);
      if (result.status === "ok") {
        if (mask) problems.push(`${result.client} ${result.subject} now passes; remove its mask (${mask.pa ?? mask.todo}) from design/behavior/parity-exceptions.json.`);
        continue;
      }
      if (mask) continue;
      problems.push(`${result.client} ${result.subject}: ${result.status} (${section} run of ${run.ranAt}, changeset ${run.changeset})\n${result.diff ?? result.error ?? ""}`);
    }
  }
  for (const entry of entries) for (const subject of [entry.subject].flat()) {
    if (!seen.has(`${entry.client} ${subject}`)) problems.push(`The mask for ${entry.client} ${subject} matches no verdict; remove it from design/behavior/parity-exceptions.json.`);
  }
  if (problems.length) throw new Error(`${problems.join("\n\n")}\n\n${MOVES}`);
  expect(problems).toEqual([]);
});
