import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_STANDALONE_DIRECTORY, writeStandaloneTools } from "../src/standalone/build";

const { values } = parseArgs({ options: { out: { type: "string" } } });
const directory = values.out ? resolve(values.out) : DEFAULT_STANDALONE_DIRECTORY;
const changed = await writeStandaloneTools(directory);
console.log(`Standalone tools in ${directory}: ${changed.length ? `updated ${changed.join(", ")}` : "up to date"}`);
