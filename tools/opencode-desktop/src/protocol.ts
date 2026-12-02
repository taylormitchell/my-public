import { Schema } from "effect"
import { Rpc } from "@opencode/plugin/rpc"

const standard = Schema.toStandardSchemaV1

export const Action = Schema.Union([
  Schema.Struct({ type: Schema.Literal("tabs.list") }),
  Schema.Struct({
    type: Schema.Literal("tabs.open"),
    sessionID: Schema.String,
    focus: Schema.Boolean,
    raise: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("tabs.focus"), key: Schema.String, raise: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("tabs.close"), key: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("notify"),
    title: Schema.String,
    message: Schema.optional(Schema.String),
    sessionID: Schema.optional(Schema.String),
  }),
])
export type Action = typeof Action.Type

export const Command = Schema.Struct({ requestID: Schema.String, action: Action })
export type Command = typeof Command.Type

export const Outcome = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: Schema.Unknown }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.String }),
])
export type Outcome = typeof Outcome.Type

export const Tab = Schema.Struct({
  key: Schema.String,
  active: Schema.Boolean,
  sessionID: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
  server: Schema.optional(Schema.String),
  sameServer: Schema.Boolean,
})
export type Tab = typeof Tab.Type

const window = { windowID: Schema.String, focusedAt: Schema.Number }

export const Definition = Rpc.define({
  id: "taylor.desktop",
  methods: {
    poll: {
      input: standard(Schema.Struct(window)),
      output: standard(Schema.Struct({ commands: Schema.Array(Command) })),
    },
    focus: { input: standard(Schema.Struct(window)), output: standard(Schema.Null) },
    result: {
      input: standard(Schema.Struct({ windowID: Schema.String, requestID: Schema.String, outcome: Outcome })),
      output: standard(Schema.Null),
    },
  },
  events: {},
})
