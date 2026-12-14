/** A fixture's OpenCode session as the `details` the server answers with, for the tests, mocks and seeds that fake a live session. */
export type FakeSession = {
  availability?: string;
  state: string;
  activity?: string | null;
  serverId?: string;
  serverUrl?: string | null;
  directory?: string | null;
  webUrl?: string | null;
  reply?: { at: number; state: string; activity: string } | null;
};

const STATES: Record<string, string> = { permission: "attention", blocked: "attention" };

export function fakeSessionDetails(uri: string, title: string, session: FakeSession): Record<string, unknown> {
  const sessionId = /ses_\w+$/.exec(uri)?.[0] ?? uri;
  const replied = session.state === "replied";
  const state = replied ? session.reply?.state ?? "idle" : session.state;
  return {
    provider: "opencode",
    uri,
    title,
    state: STATES[state] ?? state,
    ...(session.activity ? { stateLabel: replied ? session.reply?.activity ?? session.activity : session.activity } : {}),
    ...(replied ? { unread: { at: session.reply?.at ?? 0, label: session.activity ?? "Replied" } } : {}),
    ...(session.webUrl ? { open: session.webUrl } : {}),
    ...(session.serverId ? { source: `opencode/${session.serverId}` } : {}),
    ...(session.availability && session.availability !== "available" ? { unavailable: session.availability === "missing" ? "missing" : "unreachable" } : {}),
    data: { sessionId, ...(session.serverId ? { serverId: session.serverId } : {}), ...(session.serverUrl ? { serverUrl: session.serverUrl } : {}), ...(session.directory ? { directory: session.directory } : {}) },
    updatedAt: null,
    error: null,
  };
}
