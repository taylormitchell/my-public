import { publishApi, publishStatic } from "@my/app-server";
import { exec, retry } from "@my/deploy-shared/utils";
import { stageStatic } from "./stage";

async function main() {
  await publishApi({
    app: "workbench",
    handler: new URL("./api.ts", import.meta.url),
  });
  await retry(
    () => exec("curl -fsS -H 'x-app-name: workbench' http://127.0.0.1:3010/api/wb/docs -o /dev/null"),
    { numRetries: 6, delay: 2_000 },
  );
  await publishStatic({ app: "workbench", source: await stageStatic() });
}

if (import.meta.main) {
  await main();
}
