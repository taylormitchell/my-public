/**
 * A link provider to copy from and to try the plugin system with (docs/PLUGINS.md). It recognises
 * `https://example.test/<n>` and makes up live details from the number, so every state shows somewhere:
 * add it to `plugins` in `~/.config/ori/config.json`, then paste a few such URLs as links or as a todo's URL.
 */
import { definePlugin, type LinkDetails } from "../plugin";

const STATES = [
  { state: "working", stateLabel: "CI running" },
  { state: "attention", stateLabel: "Changes requested", badges: [{ label: "Blocked", tone: "warn" }] },
  { state: "failed", stateLabel: "CI failed", badges: [{ label: "3 checks failing", tone: "bad" }] },
  { state: "done", stateLabel: "Merged", badges: [{ label: "Approved", tone: "good" }] },
  { state: "watching", stateLabel: "In merge queue", mark: "merge" },
  { state: "watching", stateLabel: "Awaiting review", mark: "review" },
  { state: "working", stateLabel: "Queued", mark: "queue" },
] satisfies Array<Omit<LinkDetails, "title">>;

export default definePlugin({
  id: "example-links",
  setup(ctx) {
    const registration = ctx.links.provide({
      id: "example",
      match: (uri) => {
        const number = /^https:\/\/example\.test\/(\d+)$/.exec(uri)?.[1];
        return number ? { key: number } : null;
      },
      fetch: async (refs) => new Map(refs.map((ref) => [ref.key, {
        title: `Example change #${ref.key}`,
        subtitle: `example/repo#${ref.key}`,
        ...STATES[Number(ref.key) % STATES.length]!,
        actions: [{ label: "Open checks", url: `${ref.uri}/checks` }],
      }])),
    });
    return () => registration.dispose();
  },
});
