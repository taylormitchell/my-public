export * from "./gen/types.gen";

import { createClient } from "./gen/client/client.gen";
import type { Config } from "./gen/client/types.gen";
import { OriApiClient } from "./gen/sdk.gen";

export type OriClientConfig = Config & { baseUrl: string };

export function createOriClient(config: OriClientConfig) {
  const client = createClient({
    credentials: "include",
    throwOnError: true,
    ...config,
    baseUrl: config.baseUrl.replace(/\/$/, ""),
  });
  return new OriApiClient({ client });
}

export type OriClient = ReturnType<typeof createOriClient>;
