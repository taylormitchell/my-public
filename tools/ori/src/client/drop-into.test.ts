import { expect, test } from "bun:test";
import { heldLinkTargets, headingLinkTarget, planDropInto, type DroppedRow } from "./drop-into";

const entry = (path: string): DroppedRow => ({ key: `entry:${path}`, kind: "entry", path, linkTarget: path });
const result = (path: string, linkTarget = path): DroppedRow => ({ key: `result:${path}`, kind: "result", path, linkTarget });
const container = (key: string, path: string, linkTargets: string[] | null = []) => ({ key, path, linkTargets: linkTargets && new Set(linkTargets) });

test("an own entry moves into a container, a result links into it, and a mix does both in order", () => {
  const projects = entry("views/today/projects");
  const tidy = result("drawer/tidy");
  const plants = result("todo/water-plants");
  expect(planDropInto([projects], container("result:drawer/tidy", "drawer/tidy"))).toEqual({ move: [projects], link: [] });
  expect(planDropInto([plants], container("entry:views/today/inbox", "views/today/inbox"))).toEqual({ move: [], link: [plants] });
  expect(planDropInto([projects, tidy, plants], container("other", "notes/archive"))).toEqual({ move: [projects], link: [tidy, plants] });
});

test("a result adds nothing in its own parent, in itself or below it, or where a link to it already is", () => {
  const plants = result("todo/water-plants");
  expect(planDropInto([plants], container("folder", "todo"))).toBeNull();
  expect(planDropInto([plants], container(plants.key, "todo/water-plants"))).toBeNull();
  expect(planDropInto([plants], container("child", "todo/water-plants/steps"))).toBeNull();
  expect(planDropInto([plants], container("hub", "notes/hub", ["todo/water-plants"]))).toBeNull();
  expect(planDropInto([plants], container("unknown", "notes/hub", null))).toEqual({ move: [], link: [plants] });
});

test("in a mix, the results that would add nothing are left out and the rest still drops", () => {
  const note = entry("views/today/note.md");
  const plants = result("todo/water-plants");
  const bank = result("todo/call-bank");
  expect(planDropInto([note, plants, bank], container("hub", "notes/hub", ["todo/call-bank"]))).toEqual({ move: [note], link: [plants] });
  expect(planDropInto([plants, bank], container("todo", "todo"))).toBeNull();
});

test("an entry cannot move into itself or its descendants, so nothing drops", () => {
  const inbox = entry("views/today/inbox");
  const plants = result("todo/water-plants");
  expect(planDropInto([inbox, plants], container(inbox.key, "views/today/inbox"))).toBeNull();
  expect(planDropInto([inbox, plants], container("child", "views/today/inbox/later"))).toBeNull();
  expect(planDropInto([plants, inbox], container(plants.key, "todo/water-plants"))).toEqual({ move: [inbox], link: [] });
});

test("a container's held link targets are its symlinks' targets and its heading links' headings", () => {
  const targets = heldLinkTargets([
    { entryKind: "symlink", targetPath: "todo/trip", link: null },
    { entryKind: "file", targetPath: null, link: { target: { kind: "ori-heading", entryPath: "notes/now.md" } } },
    { entryKind: "file", targetPath: null, link: { target: { kind: "opencode-session" } } },
    { entryKind: "directory", targetPath: null, link: null },
  ]);
  expect([...targets]).toEqual(["todo/trip", headingLinkTarget("notes/now.md")]);
});
