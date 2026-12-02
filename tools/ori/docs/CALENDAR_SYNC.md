# Calendar sync

This runbook owns the calendar sync job. [Scheduling and reminders](../design/behavior/features/scheduling-and-reminders.md)
SCH-10 and SCH-11 own what linked events mean and what the job may change;
[Queries](QUERIES.md) owns `booked`.

Linked events live in a todo's `.ori.json` as `events`, each with `calendarId`,
`id`, `start`, `end` (ISO datetimes with an offset) and optional `url`. Block time
and Link event call Google Calendar through `src/server/calendar.ts`, which uses
`@my/google` and the host's Google token, so every host that serves Ori needs
`tools/google` applied and authorized with the `calendar` scope.

On `my-server`, `ori-calendar-sync.timer` runs every fifteen minutes at :07, :22,
:37 and :52. Each run embeds Ori, catches the index up, evaluates
`type:todo booked:true -status:done -status:closed` in America/Toronto, and reads
each upcoming event from Google Calendar. Moved events are rewritten with their
new times; deleted or cancelled events are removed from `events`. Writes go
through `todo.update`, and `my-sync` commits them like any other workspace
change. The run exits nonzero when any todo failed, after processing the rest.

Run a check without writing:

```sh
bun run calendar-sync --dry-run --root ~/my
systemctl status ori-calendar-sync.timer
journalctl -u ori-calendar-sync.service -n 30 --no-pager
```
