import { Command } from "commander";
import { connectEmbeddedOriClient } from "../sdk/embedded";
import { addCheckCommand, addDocumentCommands, addIndexCommands, addInitCommand, addUsageCommand } from "./commands";

const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const message = typeof warning === "string" ? warning : warning.message;
  const type = typeof rest[0] === "string" ? rest[0] : (rest[0] as { type?: string } | undefined)?.type ?? (warning instanceof Error ? warning.name : undefined);
  if (type === "ExperimentalWarning" && message.includes("SQLite")) return;
  (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const connect = (root: string) => connectEmbeddedOriClient(root);

const program = new Command().name("ori").description("Ori workspace CLI");
addIndexCommands(program, connect);
addInitCommand(program);
addCheckCommand(program);
addUsageCommand(program);
addDocumentCommands(program, connect);
await program.parseAsync(process.argv);
