import type { Action, Command, Outcome } from "./protocol"

interface Window {
  focusedAt: number
  lastSeen: number
  queue: Command[]
  wake: (() => void) | undefined
}

interface Pending {
  readonly windowID: string
  readonly resolve: (outcome: Outcome) => void
}

export interface HubOptions {
  readonly now?: () => number
  readonly pollMs?: number
  readonly staleMs?: number
  readonly resultMs?: number
}

export function createHub(options: HubOptions = {}) {
  const now = options.now ?? Date.now
  const pollMs = options.pollMs ?? 20_000
  const staleMs = options.staleMs ?? pollMs + 15_000
  const resultMs = options.resultMs ?? 15_000
  const windows = new Map<string, Window>()
  const pending = new Map<string, Pending>()

  const touch = (windowID: string, focusedAt: number) => {
    const existing = windows.get(windowID)
    if (existing) {
      existing.lastSeen = now()
      existing.focusedAt = Math.max(existing.focusedAt, focusedAt)
      return existing
    }
    const created: Window = { focusedAt, lastSeen: now(), queue: [], wake: undefined }
    windows.set(windowID, created)
    return created
  }

  const live = () => {
    const cutoff = now() - staleMs
    for (const [id, window] of windows) {
      if (window.lastSeen >= cutoff || window.wake) continue
      windows.delete(id)
      for (const command of window.queue) settle(command.requestID, { ok: false, error: "Desktop window went away" })
    }
    return [...windows.entries()]
  }

  const settle = (requestID: string, outcome: Outcome) => {
    const entry = pending.get(requestID)
    if (!entry) return
    pending.delete(requestID)
    entry.resolve(outcome)
  }

  return {
    async poll(input: { windowID: string; focusedAt: number }, signal?: AbortSignal): Promise<Command[]> {
      const window = touch(input.windowID, input.focusedAt)
      if (window.queue.length === 0) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            signal?.removeEventListener("abort", done)
            if (window.wake === done) window.wake = undefined
            resolve()
          }
          const timer = setTimeout(done, pollMs)
          signal?.addEventListener("abort", done)
          window.wake?.()
          window.wake = done
        })
      }
      window.lastSeen = now()
      if (signal?.aborted) return []
      return window.queue.splice(0)
    },

    focus(input: { windowID: string; focusedAt: number }) {
      touch(input.windowID, input.focusedAt)
    },

    result(input: { windowID: string; requestID: string; outcome: Outcome }) {
      if (pending.get(input.requestID)?.windowID !== input.windowID) return
      settle(input.requestID, input.outcome)
    },

    windows() {
      return live().map(([id, window]) => ({ id, focusedAt: window.focusedAt }))
    },

    send(action: Action, signal?: AbortSignal): Promise<Outcome> {
      const target = live().sort(([, a], [, b]) => b.focusedAt - a.focusedAt)[0]
      if (!target) {
        return Promise.resolve({
          ok: false,
          error: "No OpenCode desktop window is connected to this server. Is the desktop app open?",
        })
      }
      const [windowID, window] = target
      const requestID = crypto.randomUUID()
      return new Promise<Outcome>((resolve) => {
        const finish = (outcome: Outcome) => {
          clearTimeout(timer)
          signal?.removeEventListener("abort", abort)
          window.queue = window.queue.filter((command) => command.requestID !== requestID)
          resolve(outcome)
        }
        const abort = () => settle(requestID, { ok: false, error: "Cancelled" })
        const timer = setTimeout(
          () => settle(requestID, { ok: false, error: "The desktop app did not respond in time" }),
          resultMs,
        )
        pending.set(requestID, { windowID, resolve: finish })
        signal?.addEventListener("abort", abort)
        window.queue.push({ requestID, action })
        window.wake?.()
      })
    },
  }
}

export type Hub = ReturnType<typeof createHub>

const KEY = Symbol.for("taylor.desktop.hub.v1")

export function sharedHub(): Hub {
  const store = globalThis as typeof globalThis & { [KEY]?: Hub }
  store[KEY] ??= createHub()
  return store[KEY]
}
