import { Schema } from "effect"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { Ipc, Plugin } from "@opencode/plugin/gui"
import {
  createLinkInbox,
  findSessionServer,
  parseSessionLink,
  resolveServer,
  searchOrder,
  type SessionLink,
} from "./links"
import { perform, type Desktop } from "./perform"
import { Definition, type Command, type Outcome } from "./protocol"

const Raise = Ipc.define({ id: "taylor.desktop.raise", methods: { raise: {} } })

const Links = Ipc.define({
  id: "taylor.desktop.links",
  methods: { take: { output: Schema.Array(Schema.String) } },
  events: { arrived: Schema.Null },
})

type Failure = { readonly type?: string }

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
    function done() {
      clearTimeout(timer)
      resolve()
    }
  })

export default Plugin.define({
  setup(ctx) {
    const raise = ctx.main(Raise)
    const desktop: Desktop = {
      tabs: ctx.tabs,
      attention: ctx.attention,
      raise: () => void raise.raise({ signal: ctx.signal }).catch(() => undefined),
    }

    const windowID = crypto.randomUUID()
    let focusedAt = document.hasFocus() ? Date.now() : 0
    const rpcFor = (serverID: string) => ctx.servers.get(serverID)?.client.rpc(Definition)

    const runCommand = async (serverID: string, command: Command) => {
      let outcome: Outcome
      try {
        outcome = { ok: true, value: await perform(desktop, serverID, command.action) }
      } catch (error) {
        outcome = { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      await rpcFor(serverID)
        ?.result({ windowID, requestID: command.requestID, outcome }, { signal: ctx.signal })
        .catch(() => undefined)
    }

    const pollLoop = async (serverID: string, signal: AbortSignal) => {
      while (!signal.aborted) {
        const server = ctx.servers.get(serverID)
        if (!server?.connected) {
          await sleep(2_000, signal)
          continue
        }
        try {
          const { commands } = await server.client
            .rpc(Definition)
            .poll({ windowID, focusedAt }, { signal })
          for (const command of commands) void runCommand(serverID, command)
        } catch (error) {
          if (signal.aborted) return
          const type = (error as Failure | undefined)?.type
          await sleep(type === "rpc.unavailable" || type === "rpc.method_not_found" ? 60_000 : 5_000, signal)
        }
      }
    }

    const loops = new Map<string, AbortController>()
    createEffect(() => {
      const ids = new Set(ctx.servers.list())
      for (const [id, controller] of loops) {
        if (ids.has(id)) continue
        controller.abort()
        loops.delete(id)
      }
      for (const id of ids) {
        if (loops.has(id)) continue
        const controller = new AbortController()
        loops.set(id, controller)
        void pollLoop(id, AbortSignal.any([controller.signal, ctx.signal]))
      }
    })
    onCleanup(() => loops.forEach((controller) => controller.abort()))

    const onFocus = () => {
      focusedAt = Date.now()
      for (const id of loops.keys()) {
        void rpcFor(id)?.focus({ windowID, focusedAt }, { signal: ctx.signal }).catch(() => undefined)
      }
    }
    window.addEventListener("focus", onFocus)
    onCleanup(() => window.removeEventListener("focus", onFocus))

    const listedServers = () =>
      ctx.servers.list().flatMap((id) => {
        const server = ctx.servers.get(id)
        return server ? [server] : []
      })

    const openOnAnyServer = async (link: SessionLink) => {
      for (let attempt = 0; ; attempt++) {
        const servers = searchOrder(listedServers())
        const server = await findSessionServer(
          link.id,
          servers.filter((candidate) => candidate.connected),
          async (candidate, id) => {
            if (candidate.data.session.get(id)) return true
            await candidate.client.session.get({ sessionID: id }, { signal: AbortSignal.timeout(3_000) })
            return true
          },
        )
        if (ctx.signal.aborted) return
        if (server) {
          ctx.tabs.open({ server: server.id, id: link.id }, { focus: true })
          return
        }
        if (attempt >= 5 || servers.every((candidate) => candidate.connected)) break
        await sleep(2_000, ctx.signal)
      }
      ctx.toast.show({
        title: "Session not found",
        description: link.host
          ? `No connected server named "${link.host}" or holding ${link.id}`
          : `No connected server holds ${link.id}`,
        variant: "error",
      })
    }

    const [pending, setPending] = createSignal<readonly SessionLink[]>([])
    createEffect(() => {
      const links = pending()
      if (links.length === 0) return
      const servers = listedServers()
      if (servers.length === 0) return
      for (const link of links) {
        const server = resolveServer(link, servers)
        if (server) ctx.tabs.open({ server: server.id, id: link.id }, { focus: true })
        else void openOnAnyServer(link)
      }
      setPending([])
    })
    const links = ctx.main(Links)
    const takeLinks = async () => {
      const urls = await links.take({ signal: ctx.signal }).catch(() => [])
      const parsed = urls.flatMap((url) => parseSessionLink(url) ?? [])
      if (parsed.length) setPending((current) => [...current, ...parsed])
    }
    onCleanup(links.on("arrived", () => void takeLinks()))
    void takeLinks()
  },
  async main(ctx) {
    const inbox = createLinkInbox()
    const links = ctx.provide(Links, { take: () => inbox.take() })
    const { app } = await import("electron")
    const onOpenUrl = (_event: unknown, url: string) => {
      if (!inbox.push(url)) return
      ctx.log.write("info", "taylor.desktop session link received", { url })
      links.emit("arrived", null, ctx.windows.focused()?.id)
    }
    app.on("open-url", onOpenUrl)
    ctx.onCleanup(() => app.off("open-url", onOpenUrl))

    ctx.provide(Raise, {
      raise: (_input, caller) => {
        const win = ctx.windows.get(caller.window)
        if (!win) return
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      },
    })
  },
})
