export interface SessionLink {
  readonly url: string
  readonly host: string | undefined
  readonly id: string
}

export interface ServerLike {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly builtin: boolean
}

const SESSION_ID = /^ses_[A-Za-z0-9]+$/

export function parseSessionLink(input: string): SessionLink | null {
  if (!input.startsWith("opencode://")) return null
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  const host = decodeURIComponent(url.hostname).toLowerCase()
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  if (host === "session" && parts.length === 1 && SESSION_ID.test(parts[0]!)) {
    return { url: input, host: undefined, id: parts[0]! }
  }
  if (host && parts.length === 2 && parts[0] === "session" && SESSION_ID.test(parts[1]!)) {
    return { url: input, host, id: parts[1]! }
  }
  return null
}

function hostnameOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

export function resolveServer<S extends ServerLike>(link: SessionLink, servers: readonly S[]): S | undefined {
  if (!link.host) return undefined
  const host = link.host
  return (
    servers.find((server) => server.name.toLowerCase() === host) ??
    servers.find((server) => hostnameOf(server.url) === host) ??
    servers.find((server) => hostnameOf(server.url)?.split(".")[0] === host)
  )
}

export function searchOrder<S extends ServerLike>(servers: readonly S[]): S[] {
  return [...servers.filter((server) => server.builtin), ...servers.filter((server) => !server.builtin)]
}

export async function findSessionServer<S extends { readonly id: string }>(
  id: string,
  servers: readonly S[],
  exists: (server: S, id: string) => Promise<boolean>,
): Promise<S | undefined> {
  const found = await Promise.all(servers.map((server) => exists(server, id).catch(() => false)))
  return servers[found.indexOf(true)]
}

export interface LinkInbox {
  push(url: string): boolean
  take(): string[]
}

export function createLinkInbox(): LinkInbox {
  let urls: string[] = []
  return {
    push(url) {
      if (!parseSessionLink(url)) return false
      urls.push(url)
      return true
    },
    take() {
      const taken = urls
      urls = []
      return taken
    },
  }
}
