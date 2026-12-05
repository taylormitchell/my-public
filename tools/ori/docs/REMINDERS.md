# Reminders

This runbook owns reminder configuration, sender operation, and delivery
bookkeeping. [Scheduling and reminders](../design/behavior/features/scheduling-and-reminders.md)
owns intended lifecycle and user interactions. The current SDK accepts:

```ts
await ori.todo.update({
  path: "todo/areas/health/call-the-dentist",
  patch: { reminder: { at: "2026-09-18T09:00:00-04:00" } },
});
```

Todos store the reminder in their directory's `.ori.json` alongside other
metadata:

```json
{
  "type": "todo",
  "reminder": { "at": "2026-09-18T09:00:00-04:00" }
}
```

Use an explicit UTC offset or `Z` when editing metadata or calling the SDK.
Reminders identify an instant, so travel or a later timezone change does not
shift an existing reminder. Set `reminder: null` through the SDK to clear it.

## Runtime

A systemd timer on `my-server` runs the reminder runner every five minutes. Each
pass embeds Ori, catches the shared index up from git, and reads only the todos
that set a reminder, so it does not walk the workspace. Other machines edit
reminders but do not send them.

A device that delivers reminders itself claims them: the iOS app writes what it
has scheduled as local notifications to `.ori/reminder-claims/<device>.json`
(`{ device, refreshedAt, reminders: [{ id, at, path, claimedAt }] }`, where
`claimedAt` is the last refresh at which the reminder was still pending), which
Tide syncs here. Before sending, the runner reads every claims file. A due
reminder whose todo ID and normalized instant are claimed is skipped, recorded
in the ledger as accepted and counted as `claimed`, only while the claim holds:
`refreshedAt` is within the last 6 hours and `claimedAt` is before the
reminder's instant. Otherwise it is sent through Pushover as before, and the log
says whose claim it overrode. The app rewrites the file when its reminders
change and at least every half hour while it runs, so a phone that was deleted,
switched off, never set up, or stopped syncing stops holding its claims within 6
hours; nothing needs deleting. A claim stays in the file a week past its
instant, so a pass after the phone delivered it still finds it. A claim that
never reached this host, or a phone not refreshed in the 6 hours before a
reminder, means one duplicate.

Changes made elsewhere must sync to `my-server` before this runner sees them,
including cancellations. Sending leaves todo metadata unchanged. The ledger's
delivery key combines workspace, stable todo ID, and reminder instant: a new
instant creates a new occurrence, while rename/move does not.

The runner's SQLite delivery ledger is durable server-local operational state,
not a disposable Ori index. Preserve it when moving the sender to another host;
discarding it can cause old reminders to send again.

By default the ledger is `~/.local/state/ori/reminders.sqlite` (or under
`XDG_STATE_HOME` when configured). The runner reads Pushover credentials from
the existing encrypted secret store, with `PUSHOVER_TOKEN`, `PUSHOVER_USER_KEY`,
`PUSHOVER_DEVICE`, and `PUSHOVER_SOUND` environment overrides.

Run from `tools/ori`:

```sh
bun run reminders --dry-run --root ~/my
systemctl status ori-reminders.timer
journalctl -u ori-reminders.service -n 30 --no-pager
```

Dry-run checks pending deliveries without sending or recording acceptance.
Overdue reminders catch up oldest-first, at most ten per pass by default; use
`--max` to change that limit for a manual run. Failed sends remain eligible for
a later pass. Todos without a stable `id` are logged and skipped; setting their
reminder through the SDK or TUI assigns an ID automatically.

Delivery is best-effort: server downtime, Git sync, network access, and device
notification settings can delay a push. A successful provider response records
acceptance by Pushover, not proof that you saw the notification. If Pushover
accepts a message but its response is lost, a retry can produce a duplicate.
