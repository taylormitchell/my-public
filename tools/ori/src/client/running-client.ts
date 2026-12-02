import type { OriClientsReportResponse } from "../sdk/gen/types.gen";

export type ClientCommand = OriClientsReportResponse["commands"][number];

/** Each client says how it carries out every command an agent can send it (NAV-16). */
export type ClientCommandHandlers = { [Kind in ClientCommand["kind"]]: (command: Extract<ClientCommand, { kind: Kind }>) => Promise<void> };

export async function runClientCommands(commands: ClientCommand[], handlers: ClientCommandHandlers): Promise<void> {
  for (const command of commands) {
    switch (command.kind) {
      case "open":
        await handlers.open(command);
        break;
    }
  }
}
