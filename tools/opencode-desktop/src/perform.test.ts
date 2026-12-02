import { describe, expect, it, mock } from "bun:test"
import { perform, type Desktop } from "./perform"

const server = (id: string, name: string) => ({
  id,
  name,
  data: { session: { get: (sessionID: string) => (sessionID === "ses_a" ? { title: "Session A" } : undefined) } },
})

function fakeDesktop() {
  const desktop = {
    tabs: {
      list: () => [
        { key: "t1", active: true, session: { id: "ses_a", location: { directory: "/repo" }, server: server("sidecar", "Local") } },
        { key: "t2", active: false, session: { id: "ses_b", location: undefined, server: server("remote", "my-pc") } },
        { key: "t3", active: false, session: undefined },
      ],
      open: mock(() => {}),
      focus: mock(() => {}),
      close: mock(() => {}),
    },
    attention: { notify: mock(async () => ({ shown: true })) },
    raise: mock(() => {}),
  } satisfies Desktop
  return desktop
}

describe("perform", () => {
  it("lists tabs with titles and marks other servers", async () => {
    expect(await perform(fakeDesktop(), "sidecar", { type: "tabs.list" })).toEqual([
      { key: "t1", active: true, sessionID: "ses_a", title: "Session A", directory: "/repo", server: "Local", sameServer: true },
      { key: "t2", active: false, sessionID: "ses_b", server: "my-pc", sameServer: false },
      { key: "t3", active: false, sameServer: false },
    ])
  })

  it("opens a session on the polling server and raises on request", async () => {
    const desktop = fakeDesktop()
    await perform(desktop, "sidecar", { type: "tabs.open", sessionID: "ses_x", focus: true, raise: true })
    expect(desktop.tabs.open).toHaveBeenCalledWith({ server: "sidecar", id: "ses_x" }, { focus: true })
    expect(desktop.raise).toHaveBeenCalled()
  })

  it("rejects focus or close of an unknown tab", async () => {
    const desktop = fakeDesktop()
    await expect(perform(desktop, "sidecar", { type: "tabs.close", key: "nope" })).rejects.toThrow("desktop.tabs.list")
    await perform(desktop, "sidecar", { type: "tabs.focus", key: "t2", raise: false })
    expect(desktop.tabs.focus).toHaveBeenCalledWith("t2")
    expect(desktop.raise).not.toHaveBeenCalled()
  })

  it("notifies about a session on the polling server", async () => {
    const desktop = fakeDesktop()
    await perform(desktop, "sidecar", { type: "notify", title: "Done", sessionID: "ses_a" })
    expect(desktop.attention.notify).toHaveBeenCalledWith({ title: "Done", session: { server: "sidecar", id: "ses_a" } })
  })
})
