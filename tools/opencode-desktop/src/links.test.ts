import { describe, expect, it } from "bun:test"
import { createLinkInbox, findSessionServer, parseSessionLink, resolveServer, searchOrder } from "./links"

const id = "ses_e774ac43dffd6s4ueJplsLcp91"

describe("parseSessionLink", () => {
  it("parses links to the app's own server", () => {
    expect(parseSessionLink(`opencode://session/${id}`)).toMatchObject({ host: undefined, id })
  })

  it("parses links that name a server", () => {
    expect(parseSessionLink(`opencode://my-pc/session/${id}`)).toMatchObject({ host: "my-pc", id })
  })

  it.each([
    "opencode://console/authorized?window=1",
    "opencode://new-session?directory=/tmp",
    "opencode://session/",
    "opencode://session/not-a-session",
    `opencode://session/${id}/extra`,
    `https://session/${id}`,
  ])("ignores %s", (url) => {
    expect(parseSessionLink(url)).toBeNull()
  })
})

describe("resolveServer", () => {
  const servers = [
    { id: "sidecar", name: "sidecar", url: "http://127.0.0.1:4096", builtin: true },
    { id: "https://my-pc.tailc0f1bc.ts.net:4098", name: "Home PC", url: "https://my-pc.tailc0f1bc.ts.net:4098", builtin: false },
    { id: "http://devbox:4096", name: "devbox", url: "http://devbox:4096", builtin: false },
  ]
  const link = (host?: string) => ({ url: "", host, id })

  it("leaves a link without a host to the search", () => {
    expect(resolveServer(link(), servers)).toBeUndefined()
  })

  it("matches a server's name, hostname, or first hostname label", () => {
    expect(resolveServer(link("home pc"), servers)?.name).toBe("Home PC")
    expect(resolveServer(link("devbox"), servers)?.id).toBe("http://devbox:4096")
    expect(resolveServer(link("my-pc"), servers)?.name).toBe("Home PC")
    expect(resolveServer(link("my-pc.tailc0f1bc.ts.net"), servers)?.name).toBe("Home PC")
  })

  it("returns undefined for an unknown host", () => {
    expect(resolveServer(link("nope"), servers)).toBeUndefined()
  })
})

describe("searchOrder", () => {
  it("puts the built-in server first and keeps the rest in order", () => {
    const servers = [
      { id: "a", name: "a", url: "http://a", builtin: false },
      { id: "sidecar", name: "sidecar", url: "http://127.0.0.1:4096", builtin: true },
      { id: "b", name: "b", url: "http://b", builtin: false },
    ]
    expect(searchOrder(servers).map((server) => server.id)).toEqual(["sidecar", "a", "b"])
  })
})

describe("findSessionServer", () => {
  it("returns the first server that has the session, skipping failures", async () => {
    const servers = [{ id: "a" }, { id: "b" }, { id: "c" }]
    const found = await findSessionServer(id, servers, async (server) => {
      if (server.id === "a") throw new Error("404")
      return server.id !== "a"
    })
    expect(found?.id).toBe("b")
  })

  it("returns undefined when no server has it", async () => {
    expect(await findSessionServer(id, [{ id: "a" }], async () => false)).toBeUndefined()
  })
})

describe("createLinkInbox", () => {
  it("keeps only session links and hands each out once", () => {
    const inbox = createLinkInbox()
    expect(inbox.push(`opencode://session/${id}`)).toBe(true)
    expect(inbox.push("opencode://new-session?directory=/tmp")).toBe(false)
    expect(inbox.push(`opencode://my-mac/session/${id}`)).toBe(true)
    expect(inbox.take()).toEqual([`opencode://session/${id}`, `opencode://my-mac/session/${id}`])
    expect(inbox.take()).toEqual([])
  })
})
