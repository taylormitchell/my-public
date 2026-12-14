#!/usr/bin/env bun

import { Command } from "commander";
import { addCheckCommand, addDocumentCommands, addIndexCommands, addInitCommand, addUsageCommand } from "../cli/commands";
import { addOpenCodeToolCommands } from "../plugins/opencode/tools";
import { connectOriClient } from "./lib/api";

async function main(): Promise<void> {
  const program = new Command()
    .name("ori")
    .description("Navigate an ori filesystem base")
    .argument("[path]", "item path to open")
    .option("-c, --continue", "open the last location in this workspace")
    .option("--icons <theme>", "icon theme: unicode, nerd, or nerd-yazi");

  addIndexCommands(program, connectOriClient);
  addInitCommand(program);
  addCheckCommand(program);
addUsageCommand(program);
  addOpenCodeToolCommands(program);
  addDocumentCommands(program, connectOriClient);

  program
    .command("mcp")
    .description("Serve the Ori API as an MCP server over stdio")
    .action(async () => (await import("../mcp/server")).serveOriMcp());

  program
    .action(
      async (
        initialPath: string | undefined,
        options: { continue?: boolean; icons?: string },
      ) => {
        if (initialPath !== undefined && options.continue) {
          program.error("--continue cannot be used with an explicit path");
        }
        // Only the app needs the terminal UI, which takes longer to load than a command takes to run.
        const [{ runOriApp }, { resolveIconTheme }] = await Promise.all([import("./run"), import("./lib/icons")]);
        await runOriApp({
          initialPath,
          continue: options.continue,
          iconTheme: resolveIconTheme(
            options.icons ?? process.env.ORI_ICON_THEME,
          ),
        });
      },
    );

  await program.parseAsync(process.argv);
}

if (import.meta.main) await main();
