import { describe, expect, it } from "bun:test"
import { createHub } from "./hub"

describe("hub", () => {
  it("fails fast with no desktop window", async () => {
    const hub = createHub()
    expect(await hub.send({ type: "tabs.list" })).toMatchObject({ ok: false })
  })

  it("delivers a command to a waiting poll and resolves with the window's result", async () => {
    const hub = createHub({ pollMs: 1_000 })
    const poll = hub.poll({ windowID: "w1", focusedAt: 1 })
    const sent = hub.send({ type: "tabs.list" })
    const [command] = await poll
    expect(command!.action).toEqual({ type: "tabs.list" })
    hub.result({ windowID: "w1", requestID: command!.requestID, outcome: { ok: true, value: [] } })
    expect(await sent).toEqual({ ok: true, value: [] })
  })

  it("queues for the most recently focused window and ignores results from others", async () => {
    const hub = createHub({ pollMs: 1_000 })
    hub.focus({ windowID: "old", focusedAt: 1 })
    hub.focus({ windowID: "new", focusedAt: 2 })
    const sent = hub.send({ type: "tabs.list" })
    const [command] = await hub.poll({ windowID: "new", focusedAt: 2 })
    hub.result({ windowID: "old", requestID: command!.requestID, outcome: { ok: true, value: "wrong" } })
    hub.result({ windowID: "new", requestID: command!.requestID, outcome: { ok: true, value: "right" } })
    expect(await sent).toEqual({ ok: true, value: "right" })
  })

  it("times out when the window never answers", async () => {
    const hub = createHub({ resultMs: 10 })
    hub.focus({ windowID: "w1", focusedAt: 1 })
    expect(await hub.send({ type: "tabs.list" })).toMatchObject({ ok: false, error: expect.stringContaining("respond") })
  })

  it("forgets windows that stopped polling", async () => {
    let now = 0
    const hub = createHub({ now: () => now, staleMs: 100 })
    hub.focus({ windowID: "w1", focusedAt: 1 })
    now = 500
    expect(hub.windows()).toEqual([])
    expect(await hub.send({ type: "tabs.list" })).toMatchObject({ ok: false })
  })

  it("returns an empty poll when aborted", async () => {
    const hub = createHub({ pollMs: 10_000 })
    const controller = new AbortController()
    const poll = hub.poll({ windowID: "w1", focusedAt: 1 }, controller.signal)
    controller.abort()
    expect(await poll).toEqual([])
  })
})
