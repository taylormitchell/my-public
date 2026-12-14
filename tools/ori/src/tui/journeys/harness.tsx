import { afterAll } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { CliRenderEvents } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { TerminalControl } from "@kitlangton/terminal-control";
import { waitForPickerOption } from "./picker";
import { createEmbeddedOriClient, disposeOriClient } from "../../sdk/runtime";
import { createRunningClients } from "../../server/clients";
import { runOriApp } from "../run";

export const CAPTURE = process.env.ORI_E2E_CAPTURE === "1";
export const CAPTURE_ROOT = join(import.meta.dir, "..", "..", "..", ".e2e", "terminal-control");
const ORI_MAIN = join(import.meta.dir, "..", "main.tsx");
const QUIET_MS = 30;
const encoder = new TextEncoder();
// Each test process gets its own shared clipboard file, so other TUI runs on the machine cannot change it mid-journey.
process.env.ORI_CLIPBOARD_FILE ??= join(tmpdir(), `ori-clipboard-test-${process.pid}.json`);
const terminalEnv = { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone, ORI_CLIPBOARD_FILE: process.env.ORI_CLIPBOARD_FILE };

const roots: string[] = [];

afterAll(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** An interactive client builds a missing index in a child process, which is most of a cold launch. */
async function buildIndex(root: string): Promise<void> {
  const client = createEmbeddedOriClient(root);
  await client.ori.index.refresh({ throwOnError: true });
  await disposeOriClient(client);
}

export type JourneySnapshot = {
  text: string;
  frame: {
    rows: number;
    cursor: { y: number } | null;
    cells: ReadonlyArray<{ y: number; attributes: { bold: boolean } }>;
  };
};

/** The part of Terminal Control's Session that journeys use, so one journey runs on either driver. */
export type JourneySession = {
  keyboard: { write(bytes: Uint8Array): Promise<unknown> };
  screen: {
    text(options?: { settleMs?: number; deadlineMs?: number }): Promise<string>;
    waitForText(text: string | RegExp, options?: { timeoutMs?: number }): Promise<void>;
    waitForIdle(options?: { quietForMs?: number; timeoutMs?: number }): Promise<void>;
    /** Starts recording every frame drawn, on the driver that draws them itself; the returned function stops it and gives each frame's text. */
    record?(): () => string[];
    waitUntil(
      predicate: (snapshot: JourneySnapshot) => boolean | Promise<boolean>,
      options?: { timeoutMs?: number },
    ): Promise<unknown>;
  };
};

async function mountOri(root: string, initialPath: string | undefined, viewport: { cols: number; rows: number }) {
  const { renderer, captureCharFrame, captureSpans } = await createTestRenderer({
    width: viewport.cols,
    height: viewport.rows,
    targetFps: 500,
    maxFps: 500,
  });
  renderer.getPalette = () => Promise.reject(new Error("the test renderer has no terminal to ask"));
  const workingDirectory = process.cwd();
  process.chdir(root);
  let appError: unknown;
  let requests = 0;
  const keyListenersBefore = renderer.keyInput.listenerCount("keypress");
  const finished = runOriApp({ initialPath, iconTheme: "unicode" }, {
    createRenderer: async () => renderer,
    runningClients: createRunningClients(),
    onRequest: (response) => {
      requests++;
      const done = () => requests--;
      response.then(done, done);
    },
  }).catch((error) => {
    appError = error;
  });
  // The terminal's keys reach the app once the keymap and the startup hold are listening.
  while (renderer.keyInput.listenerCount("keypress") < keyListenersBefore + 2 && !appError) await new Promise((resolve) => setImmediate(resolve));
  const text = () => captureCharFrame().split("\n").map((line) => line.trimEnd()).join("\n").trimEnd();
  const snapshot = (): JourneySnapshot => {
    const cursor = renderer.getCursorState();
    return {
      text: text(),
      frame: {
        rows: viewport.rows,
        cursor: cursor.visible ? { y: cursor.y - 1 } : null,
        get cells() {
          return captureSpans().lines.flatMap((line, y) => line.spans.map((span) => ({ y, attributes: { bold: (span.attributes & 1) !== 0 } })));
        },
      },
    };
  };
  const nextFrame = (timeoutMs: number) => new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      renderer.off(CliRenderEvents.FRAME, done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    renderer.on(CliRenderEvents.FRAME, done);
  });
  // Reading the screen waits for the requests and renders in flight. A key
  // waits only for requests: the journeys move on when a file or row changes,
  // before the reload that follows it, which a person would still be watching.
  // It does not wait for renders, so the app must act on a key sent at any moment.
  const requestsDone = async () => {
    while (requests > 0) await Bun.sleep(1);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const settled = async () => {
    for (let calmTurns = 0; calmTurns < 3;) {
      const { hasScheduledRender, isRendering } = renderer.getSchedulerState();
      const calm = requests === 0 && !hasScheduledRender && !isRendering;
      calmTurns = calm ? calmTurns + 1 : 0;
      await (calm ? new Promise((resolve) => setImmediate(resolve)) : Bun.sleep(1));
    }
  };
  const waitForIdle = async () => {
    await settled();
    await Bun.sleep(QUIET_MS);
    await settled();
  };
  const waitUntil: JourneySession["screen"]["waitUntil"] = async (predicate, { timeoutMs = 5_000 } = {}) => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      if (appError) throw appError;
      if (await predicate(snapshot())) return;
      if (Date.now() >= deadline) throw new Error("timed out waiting for visible terminal predicate");
      await nextFrame(10);
    }
  };
  const record = () => {
    const frames: string[] = [];
    const frame = () => frames.push(text());
    renderer.on(CliRenderEvents.FRAME, frame);
    return () => {
      renderer.off(CliRenderEvents.FRAME, frame);
      return frames;
    };
  };
  const session: JourneySession = {
    keyboard: {
      write: async (bytes) => {
        await requestsDone();
        renderer.stdin.emit("data", Buffer.from(bytes));
      },
    },
    screen: {
      text: async () => {
        await settled();
        return text();
      },
      waitForText: async (expected, options) => {
        await waitUntil(({ text }) => typeof expected === "string" ? text.includes(expected) : expected.test(text), options);
      },
      waitForIdle,
      waitUntil,
      record,
    },
  };
  return {
    session,
    close: async () => {
      renderer.destroy();
      await finished;
      process.chdir(workingDirectory);
      if (appError) throw appError;
    },
  };
}

export async function workspace(
  settings: { filter?: string; notesParent?: string; viewParent?: string } = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ori-e2e-"));
  roots.push(root);
  await mkdir(join(root, ".ori"));
  await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
  await writeFile(
    join(root, ".ori", "settings.json"),
    JSON.stringify({
      defaultParent: "",
      ...(settings.filter ? { filter: settings.filter } : {}),
      ...(settings.notesParent ? { notesParent: settings.notesParent } : {}),
      todoParent: "",
      viewParent: settings.viewParent ?? "",
    }),
  );
  return root;
}

export async function withOri(
  root: string,
  initialPath: string | undefined,
  captureName: string,
  run: (session: JourneySession) => Promise<void>,
  viewport: { cols: number; rows: number } = { cols: 120, rows: 36 },
): Promise<void> {
  if (CAPTURE) return withTerminalOri(root, initialPath, captureName, run, viewport);
  if (!(await Bun.file(join(root, ".ori/cache/index.sqlite")).exists())) await buildIndex(root);
  const { session, close } = await mountOri(root, initialPath, viewport);
  try {
    await run(session);
  } catch (error) {
    throw new Error(`TUI journey ${captureName} failed\n${await session.screen.text()}`, { cause: error });
  } finally {
    await close();
  }
}

export async function withTerminalOri(
  root: string,
  initialPath: string | undefined,
  captureName: string,
  run: (session: JourneySession) => Promise<void>,
  viewport: { cols: number; rows: number },
): Promise<void> {
  await using terminal = await TerminalControl.make({
    artifacts: {
      directory: CAPTURE_ROOT,
      onFailure: true,
      includeRecording: true,
      includeTranscript: false,
    },
  });
  await using session = await terminal.launch({
    command: oriCommand(initialPath),
    cwd: root,
    env: terminalEnv,
    host: "opentui",
    viewport,
    record: true,
  });
  try {
    await waitForRoute(session, root, initialPath ?? "");
    await run(session);
  } catch (error) {
    const snapshot = await session.screen.capture({ allowIncomplete: true, settleMs: 0, deadlineMs: 0 }).catch(() => null);
    throw new Error(`TUI journey ${captureName} failed\n${snapshot?.text ?? "Terminal capture unavailable"}`, { cause: error });
  } finally {
    await session.writeArtifacts(captureName);
  }
}

export async function withOriPair(
  root: string,
  firstPath: string | undefined,
  secondPath: string | undefined,
  run: (first: JourneySession, second: JourneySession) => Promise<void>,
): Promise<void> {
  await using terminal = await TerminalControl.make();
  await using first = await terminal.launch({
    command: oriCommand(firstPath),
    cwd: root,
    env: terminalEnv,
    host: "opentui",
    viewport: { cols: 120, rows: 36 },
  });
  await using second = await terminal.launch({
    command: oriCommand(secondPath),
    cwd: root,
    env: terminalEnv,
    host: "opentui",
    viewport: { cols: 120, rows: 36 },
  });
  try {
    await Promise.all([
      waitForRoute(first, root, firstPath ?? ""),
      waitForRoute(second, root, secondPath ?? ""),
    ]);
    await run(first, second);
  } catch (error) {
    const snapshots = await Promise.all([first, second].map((session) =>
      session.screen.capture({ allowIncomplete: true, settleMs: 0, deadlineMs: 0 }).catch(() => null)));
    throw new Error(`Paired TUI journey failed\n${snapshots.map((snapshot, index) =>
      `Terminal ${index + 1}\n${snapshot?.text ?? "Terminal capture unavailable"}`).join("\n")}`, { cause: error });
  }
}

function oriCommand(initialPath: string | undefined): [string, ...string[]] {
  const command: [string, ...string[]] = ["bun", "run", ORI_MAIN];
  if (initialPath !== undefined) command.push(initialPath);
  command.push("--icons", "unicode");
  return command;
}

export async function command(
  session: JourneySession,
  query: string,
  visibleOption: string,
): Promise<void> {
  await session.screen.waitForIdle({ quietForMs: 100 });
  await send(session, ":");
  await session.screen.waitForText("Command › ");
  await send(session, query);
  await waitForPickerOption(session, "Command › ", query, visibleOption);
}

export async function searchVisibleList(session: JourneySession, query: string): Promise<void> {
  await send(session, "/");
  await session.screen.waitUntil(({ frame }) => frame.cursor?.y === frame.rows - 1);
  await send(session, query);
  await session.screen.waitForIdle({ quietForMs: 100 });
  await send(session, ENTER);
  await session.screen.waitUntil(({ frame }) => frame.cursor === null);
}

export async function jump(
  session: JourneySession,
  query: string,
  visibleOption: string,
): Promise<void> {
  await session.screen.waitForIdle({ quietForMs: 100 });
  await send(session, CTRL_P);
  await session.screen.waitForText("Jump › ");
  await send(session, query);
  await waitForPickerOption(session, "Jump › ", query, visibleOption);
}

export async function screen(session: JourneySession): Promise<string> {
  return session.screen.text({ settleMs: 100, deadlineMs: 5_000 });
}

/**
 * Waits for a creation's entry to exist, as `created` reports, and for the editor to close. The
 * cursor hides as soon as an editor closes, before the frame without it is drawn, so this
 * checks again once the screen has settled.
 */
export async function waitForCreated(
  session: JourneySession,
  created: () => Promise<boolean>,
): Promise<void> {
  await session.screen.waitUntil(async () => await created().catch(() => false));
  const closed = (snapshot: JourneySnapshot) => snapshot.frame.cursor === null;
  await session.screen.waitUntil(closed);
  await session.screen.text();
  await session.screen.waitUntil(closed);
}

export async function waitForFocusedPlacement(
  session: JourneySession,
  label: string,
  depth = 0,
  status = "Moved 1 items",
): Promise<void> {
  try {
    await session.screen.waitUntil(({ text, frame }) => {
      const lines = text.split("\n");
      const rootColumn = lines.find((line) => line.includes("▾ outer/"))?.indexOf("▾");
      const row = lines.findIndex((line) => line.trimEnd().endsWith(label)
        && rootColumn !== undefined && line.indexOf(label) === rootColumn + depth * 2);
      return row >= 0
        && frame.cells.some((cell) => cell.y === row && cell.attributes.bold)
        && lines.at(-1)?.trim().startsWith(status) === true;
    });
  } catch (error) {
    throw new Error(`Timed out waiting for focused placement ${label} at depth ${depth}\n${await screen(session)}`, { cause: error });
  }
}

export async function waitForRoute(
  session: JourneySession,
  root: string,
  route: string,
): Promise<void> {
  try {
    await session.screen.waitUntil(({ text }) => {
      const location = text.split("\n")[0]?.trim() ?? "";
      const target = join(root, route);
      return (location === target || (location.startsWith("…") && target.endsWith(location.slice(1))))
        && !text.includes("Starting")
        && !text.includes("Loading base")
        && !text.includes("Reading filesystem…");
    }, { timeoutMs: 15_000 });
  } catch (error) {
    throw new Error(`Timed out waiting for ready route ${join(root, route)}\n${await screen(session)}`, { cause: error });
  }
}

export async function send(
  session: JourneySession,
  ...values: Array<string | Uint8Array>
): Promise<void> {
  for (const value of values) {
    await session.keyboard.write(
      typeof value === "string" ? encoder.encode(value) : value,
    );
  }
}

export async function order(root: string, entries: string[]): Promise<void> {
  const metadataPath = join(root, ".ori.json");
  let metadata: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(metadataPath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      metadata = Object.fromEntries(Object.entries(parsed));
    }
  } catch {
    // The first order write may create the metadata file.
  }
  await writeFile(metadataPath, JSON.stringify({ ...metadata, order: entries }));
}

/** Lists Markdown files as text items, the way a directory shows them in content mode. */
export async function showAsContent(root: string, names: string[]): Promise<void> {
  const metadataPath = join(root, ".ori.json");
  const parsed: unknown = JSON.parse(await readFile(metadataPath, "utf8").catch(() => "{}"));
  const metadata: Record<string, unknown> = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed)) : {};
  const display = metadata.display && typeof metadata.display === "object" ? Object.fromEntries(Object.entries(metadata.display)) : {};
  const items = display.items && typeof display.items === "object" ? Object.fromEntries(Object.entries(display.items)) : {};
  for (const name of names) items[name] = "content";
  await writeFile(metadataPath, JSON.stringify({ ...metadata, display: { ...display, items } }));
}

export async function directoryOrder(root: string, path: string): Promise<string[]> {
  const source = await readFile(join(root, path, ".ori.json"), "utf8");
  const parsed: unknown = JSON.parse(source);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("order" in parsed) ||
    !Array.isArray(parsed.order) ||
    !parsed.order.every((entry) => typeof entry === "string")
  ) {
    throw new Error(`Invalid directory order for ${path}`);
  }
  return parsed.order;
}

export async function waitForDirectoryTextItems(
  root: string,
  path: string,
  count: number,
): Promise<string[]> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      const order = await directoryOrder(root, path);
      if (order.filter((name) => name.endsWith(".md")).length >= count) {
        return order;
      }
    } catch {
      // The first write may not have created the order file yet.
    }
    await Bun.sleep(50);
  }
  throw new Error(`Timed out waiting for ${count} directory text items in ${path}`);
}

export async function todoFile(
  root: string,
  path: string,
  title: string,
  id = `${basename(path)}-id`,
): Promise<void> {
  await mkdir(join(root, path), { recursive: true });
  await writeFile(
    join(root, path, ".ori.json"),
    `${JSON.stringify({ type: "todo", id, title, status: "ready" })}\n`,
  );
}

export async function queryDirectory(
  root: string,
  path: string,
  title: string,
  query: string,
): Promise<void> {
  await mkdir(join(root, path), { recursive: true });
  await writeFile(
    join(root, path, ".ori.json"),
    `${JSON.stringify({ type: "query", id: `${basename(path)}-id`, title, query }, null, 2)}\n`,
  );
}

export async function todo(
  root: string,
  path: string,
): Promise<Record<string, unknown>> {
  const metadataPath = join(root, path, ".ori.json");
  const parsed: unknown = JSON.parse(await readFile(metadataPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Expected JSON todo metadata at ${metadataPath}`);
  }
  return Object.fromEntries(Object.entries(parsed));
}

export async function todoPathByTitle(
  root: string,
  parentPath: string,
  title: string,
): Promise<string> {
  for (const entry of await readdir(join(root, parentPath), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(parentPath, entry.name);
    try {
      if ((await todo(root, path)).title === title) return path;
    } catch {
      continue;
    }
  }
  throw new Error(`Could not find todo titled ${title} in ${parentPath}`);
}

export async function waitForTodoBlocked(
  root: string,
  path: string,
  expected: Record<string, string>,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = (await todo(root, path)).blocked;
    if (JSON.stringify(value) === JSON.stringify(expected)) return;
    await Bun.sleep(50);
  }
  throw new Error(`Timed out waiting for /${path} to have blocker metadata`);
}

export function addLocalDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + days);
  return formatLocalDate(date);
}

export function storedScheduleDate(frontmatter: Record<string, unknown>): string | null {
  const schedule = frontmatter.schedule;
  return schedule && typeof schedule === "object" && !Array.isArray(schedule) &&
      "by" in schedule && typeof schedule.by === "string"
    ? schedule.by
    : null;
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export async function containsBasename(root: string, name: string): Promise<boolean> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name === name) return true;
    if (entry.isDirectory() && (await containsBasename(join(root, entry.name), name)))
      return true;
  }
  return false;
}

export function bracketedPaste(value: string): Uint8Array {
  return encoder.encode(`\u001b[200~${value}\u001b[201~`);
}

export const ENTER = encoder.encode("\r");
export const ESCAPE = encoder.encode("\u001b");
export const TAB = encoder.encode("\t");
export const SHIFT_TAB = encoder.encode("\u001b[Z");
export const BACKSPACE = encoder.encode("\u007f");
export const RIGHT = encoder.encode("\u001b[C");
export const LEFT = encoder.encode("\u001b[D");
export const SHIFT_DOWN = encoder.encode("\u001b[1;2B");
export const CTRL_C = new Uint8Array([0x03]);
export const CTRL_K = new Uint8Array([0x0b]);
export const CTRL_P = new Uint8Array([0x10]);
export const CTRL_R = new Uint8Array([0x12]);
export const CTRL_X = new Uint8Array([0x18]);
export const ALT_J = encoder.encode("\u001bj");
export const ALT_K = encoder.encode("\u001bk");

/** A right-button press and release on the row showing `label`, as a terminal reports them. */
export async function rightClickRow(session: JourneySession, label: string): Promise<void> {
  const lines = (await session.screen.text()).split("\n");
  const row = lines.findIndex((line) => line.includes(label));
  if (row < 0) throw new Error(`No row shows ${label}`);
  const column = lines[row]!.indexOf(label);
  await send(session, `\u001b[<2;${column + 2};${row + 1}M`, `\u001b[<2;${column + 2};${row + 1}m`);
}

export async function scheduleOf(root: string, path: string): Promise<Record<string, unknown>> {
  const schedule = (await todo(root, path)).schedule;
  return schedule && typeof schedule === "object" && !Array.isArray(schedule) ? Object.fromEntries(Object.entries(schedule)) : {};
}

export async function waitForClipboard(session: JourneySession, text: string): Promise<void> {
  const path = process.env.ORI_CLIPBOARD_FILE!;
  await session.screen.waitUntil(async () => (await readFile(path, "utf8").catch(() => "")).includes(text), { timeoutMs: 15_000 });
}

export async function waitForCursorRow(session: JourneySession, label: string): Promise<void> {
  await session.screen.waitUntil(({ text, frame }) => {
    const row = text.split("\n").findIndex((line) => line.includes(label));
    return row >= 0 && frame.cells.some((cell) => cell.y === row && cell.attributes.bold);
  });
}

export async function waitForHeader(session: JourneySession, header: string): Promise<void> {
  await session.screen.waitUntil(({ text }) => text.split("\n")[0]?.trim() === header);
}
