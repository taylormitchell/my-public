import { Schema } from "effect"
import { Plugin } from "@opencode/plugin"
import { sharedHub, type Hub } from "./hub"
import { Definition, type Action } from "./protocol"

const raise = Schema.optional(Schema.Boolean).annotate({
  description: "Also bring the OpenCode desktop app to the front. Default false; only when the user asked to see it.",
})

const tools = [
  {
    name: "list",
    namespace: "desktop.tabs",
    description:
      "List the session tabs open in the OpenCode desktop app's most recently focused window, in strip order. `key` identifies a tab for desktop.tabs.focus/close; `active` marks the tab on screen. `sameServer` is false for tabs of sessions on other servers.",
    input: Schema.Struct({}),
    action: (): Action => ({ type: "tabs.list" }),
  },
  {
    name: "open",
    namespace: "desktop.tabs",
    description:
      "Open a session from this server as a tab in the OpenCode desktop app, or keep its existing tab. Omit sessionID to open your own session.",
    input: Schema.Struct({
      sessionID: Schema.optional(Schema.String).annotate({ description: "Session ID (ses_…). Defaults to yours." }),
      focus: Schema.optional(Schema.Boolean).annotate({
        description: "Show the tab instead of opening it in the background. Default true.",
      }),
      raise,
    }),
    action: (input: { sessionID?: string; focus?: boolean; raise?: boolean }, sessionID: string): Action => ({
      type: "tabs.open",
      sessionID: input.sessionID ?? sessionID,
      focus: input.focus ?? true,
      raise: input.raise ?? false,
    }),
  },
  {
    name: "focus",
    namespace: "desktop.tabs",
    description: "Show an open tab in the OpenCode desktop app, by the key desktop.tabs.list returned.",
    input: Schema.Struct({ key: Schema.String, raise }),
    action: (input: { key: string; raise?: boolean }): Action => ({
      type: "tabs.focus",
      key: input.key,
      raise: input.raise ?? false,
    }),
  },
  {
    name: "close",
    namespace: "desktop.tabs",
    description:
      "Close a tab in the OpenCode desktop app, by the key desktop.tabs.list returned. The user can reopen it from recently closed tabs. Only close tabs the user asked you to close.",
    input: Schema.Struct({ key: Schema.String }),
    action: (input: { key: string }): Action => ({ type: "tabs.close", key: input.key }),
  },
  {
    name: "notify",
    namespace: "desktop",
    description:
      "Send a system notification through the OpenCode desktop app, following the user's notification settings; it only shows while no app window has focus. Clicking it opens sessionID (default: your session).",
    input: Schema.Struct({
      title: Schema.String,
      message: Schema.optional(Schema.String),
      sessionID: Schema.optional(Schema.String),
    }),
    action: (input: { title: string; message?: string; sessionID?: string }, sessionID: string): Action => ({
      type: "notify",
      title: input.title,
      ...(input.message === undefined ? {} : { message: input.message }),
      sessionID: input.sessionID ?? sessionID,
    }),
  },
] as const

async function run(hub: Hub, action: Action, signal: AbortSignal) {
  const outcome = await hub.send(action, signal)
  if (!outcome.ok) throw new Error(outcome.error)
  return { content: JSON.stringify(outcome.value ?? null) }
}

export default Plugin.define({
  id: "taylor.desktop",
  setup: async (ctx) => {
    const hub = sharedHub()
    await ctx.rpc.register(Definition, {
      poll: async (input, call) => ({ commands: await hub.poll(input, call.signal) }),
      focus: async (input) => {
        hub.focus(input)
        return null
      },
      result: async (input) => {
        hub.result(input)
        return null
      },
    })
    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "desktop",
        description:
          "Control Taylor's OpenCode desktop app: its session tabs and notifications. Acts on the most recently focused window connected to this server. Change what the user sees only when they asked for it.",
      })
      for (const tool of tools) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input,
          options: { namespace: tool.namespace, codemode: true },
          execute: (input, context) =>
            run(hub, (tool.action as (input: unknown, sessionID: string) => Action)(input, context.sessionID), context.signal),
        })
      }
    })
  },
})
