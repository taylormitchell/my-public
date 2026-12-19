import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The full local check. Stages run together so the wall clock is the slowest
 * one, except the latency benchmark, which needs a quiet machine. Output is
 * held until a stage ends so failures read in one piece.
 */
type Stage = { name: string; command: string[] };

const shards = [1, 2, 3];
// On WSL 2 a process that wakes its thread pool across cores spends half its
// time doing it, and one core runs a shard's tests in half the CPU time.
const pin = (core: number) => Bun.which("taskset") ? ["taskset", "-c", String(core % cpus().length)] : [];

const concurrent: Stage[] = [
  ...shards.map((shard) => ({
    name: `bun test ${shard}/${shards.length}`,
    command: [...pin(shard), "bun", "test", "--timeout=30000", `--shard=${shard}/${shards.length}`],
  })),
  { name: "view-wasm", command: ["bun", "core/scripts/build-view.ts", "--check"] },
  { name: "typecheck", command: ["bun", "run", "typecheck"] },
  { name: "web", command: ["bun", "scripts/test-web-e2e.ts"] },
  // Browser-heavy beside the web journeys, so it yields the CPU to them; a render that misses its settle time repeats.
  { name: "realisation", command: ["nice", "-n", "10", "bun", "scripts/realisation.ts"] },
];

const scratch = await mkdtemp(join(existsSync("/dev/shm") ? "/dev/shm" : tmpdir(), "ori-test-"));
const env = {
  ...process.env,
  TMPDIR: scratch,
  ORI_STRICT_CRITICAL_PATH: "1",
  PWTEST_CACHE_DIR: join(import.meta.dir, "..", ".e2e", "playwright-cache"),
};

function start({ name, command }: Stage) {
  const startedAt = performance.now();
  const child = Bun.spawn(command, { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const output = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const finished = (async () => {
    const [[stdout, stderr], code] = await Promise.all([output, child.exited]);
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1).padStart(5);
    console.log(`${code === 0 ? "ok  " : "FAIL"} ${seconds}s  ${name}`);
    if (code !== 0) console.log(`\n--- ${name} (exit ${code}) ---\n${stdout}${stderr}\n--- end ${name} ---\n`);
    return { passed: code === 0, stdout };
  })();
  return { child, finished };
}

const startedAt = performance.now();
try {
  // The benchmark builds its fixture alongside the other stages and measures on a quiet machine after them.
  const benchCommand = ["bun", "run", "bench:interactions", "5", "--stress", "--record"];
  const bench = start({ name: "bench", command: [...benchCommand, "--wait-for-stdin"] });
  const results = await Promise.all(concurrent.map((stage) => start(stage).finished));
  Bun.spawnSync(["sync"]);
  bench.child.stdin.end();
  let benchResult = await bench.finished;
  // A budget miss right after the other stages can be the machine settling, so it has to repeat, up to twice; a real regression misses every time. A critical-path violation never gets a second try.
  for (let repeat = 1; repeat <= 2; repeat++) {
    if (!/^SLOW /m.test(benchResult.stdout) || /^critical path: /m.test(benchResult.stdout)) break;
    benchResult = await start({ name: `bench, repeated ${repeat}`, command: benchCommand }).finished;
  }
  const passed = [...results, benchResult].every((result) => result.passed);
  console.log(`${passed ? "passed" : "FAILED"} in ${((performance.now() - startedAt) / 1000).toFixed(1)}s`);
  process.exitCode = passed ? 0 : 1;
} finally {
  await rm(scratch, { recursive: true, force: true });
}
