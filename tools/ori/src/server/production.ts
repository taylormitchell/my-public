import { createOriServer } from "./http";
import { loadOriConfig } from "./config";
import { createRunningClients } from "./clients";

// App-server handler for Ori on my-server; see deploy.ts.
export default function createProductionOriServer() {
  return createOriServer({ ...loadOriConfig(), runningClients: createRunningClients() });
}
