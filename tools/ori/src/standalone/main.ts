import readme from "ori:standalone-readme";
import { runStandalone } from "./cli";

process.exitCode = await runStandalone(process.argv.slice(2), process.cwd(), readme);
