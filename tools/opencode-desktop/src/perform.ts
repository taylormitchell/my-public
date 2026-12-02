import type { Action, Tab } from "./protocol"

interface SessionInfoLike {
  readonly title?: string
}

interface ShellTabLike {
  readonly key: string
  readonly active: boolean
  readonly session:
    | {
        readonly id: string
        readonly location: { readonly directory: string } | undefined
        readonly server: {
          readonly id: string
          readonly name: string
          readonly data: { readonly session: { get(id: string): SessionInfoLike | undefined } }
        }
      }
    | undefined
}

export interface Desktop {
  readonly tabs: {
    list(): readonly ShellTabLike[]
    open(session: { server: string; id: string }, options?: { focus?: boolean }): void
    focus(key: string): void
    close(key: string): void
  }
  readonly attention: {
    notify(options: {
      title: string
      message?: string
      session?: { server: string; id: string }
    }): Promise<unknown>
  }
  readonly raise: () => void
}

export function describeTabs(desktop: Desktop, serverID: string): Tab[] {
  return desktop.tabs.list().map((tab) => {
    const session = tab.session
    if (!session) return { key: tab.key, active: tab.active, sameServer: false }
    const title = session.server.data.session.get(session.id)?.title
    return {
      key: tab.key,
      active: tab.active,
      sessionID: session.id,
      ...(title ? { title } : {}),
      ...(session.location ? { directory: session.location.directory } : {}),
      server: session.server.name,
      sameServer: session.server.id === serverID,
    }
  })
}

function requireTab(desktop: Desktop, key: string) {
  if (!desktop.tabs.list().some((tab) => tab.key === key)) {
    throw new Error(`No open tab has key ${JSON.stringify(key)}. Call desktop.tabs.list for current keys.`)
  }
}

export async function perform(desktop: Desktop, serverID: string, action: Action): Promise<unknown> {
  switch (action.type) {
    case "tabs.list":
      return describeTabs(desktop, serverID)
    case "tabs.open":
      desktop.tabs.open({ server: serverID, id: action.sessionID }, { focus: action.focus })
      if (action.raise) desktop.raise()
      return { opened: action.sessionID, focused: action.focus }
    case "tabs.focus":
      requireTab(desktop, action.key)
      desktop.tabs.focus(action.key)
      if (action.raise) desktop.raise()
      return { focused: action.key }
    case "tabs.close":
      requireTab(desktop, action.key)
      desktop.tabs.close(action.key)
      return { closed: action.key }
    case "notify":
      return desktop.attention.notify({
        title: action.title,
        ...(action.message === undefined ? {} : { message: action.message }),
        ...(action.sessionID === undefined ? {} : { session: { server: serverID, id: action.sessionID } }),
      })
  }
}
