import { expect, test } from "bun:test";
import { COMMANDS, CORE_ONLY_COMMANDS, type CommandId } from "./commands";
import { isActionId } from "./actions";
import { commandsCatalogue } from "./view";

test("ori-view's catalogue holds exactly the commands with a shared action, named as commands.ts names them", () => {
  const ids = Object.keys(COMMANDS) as CommandId[];
  const rust = commandsCatalogue().filter((command) => !CORE_ONLY_COMMANDS.has(command.id));
  expect(rust.map((command) => command.id).sort()).toEqual(ids.filter((id) => isActionId(id)).sort());
  expect(rust.map(({ id, name, group, opposite, aliases }) => ({ id, name, group, opposite, aliases }))).toEqual(rust.map(({ id }) => {
    const command: { name: string; group: string; opposite?: string; aliases?: string } = COMMANDS[id as CommandId];
    return { id, name: command.name, group: command.group, opposite: command.opposite ?? null, aliases: command.aliases ?? null };
  }));
});
