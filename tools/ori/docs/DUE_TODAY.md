# Due-today notifications

This runbook owns the scheduled page check and push configuration.
[Scheduling and reminders](../design/behavior/features/scheduling-and-reminders.md)
owns the intended notification boundary; [Queries](QUERIES.md) owns evaluation syntax.

On `my-server`, `ori-due-today.timer` runs at 08:30 and 20:30 in
`America/Toronto`. Each run embeds Ori, catches the shared index up from git,
then reads `ori.list({ path: "views/today", timeZone: "America/Toronto" })`
in the timer's own process. This includes query results and physical todo children
in the page's returned order. The saved expression owns which query results appear;
this job does not reimplement its predicates.

The notification's user-facing contract is [SCH-07](../design/behavior/features/scheduling-and-reminders.md).
The job is independent of a
TUI session and uses the existing Pushover credentials from the encrypted secret
store (or the standard `PUSHOVER_*` environment overrides). `TZ` is set to
`America/Toronto` for query evaluation so `today` matches the timer's local date.

The supplementary URL is
`https://dispatch.taylors.tech/api/open?view=todo%2Fviews%2Ftoday`.
The Dispatch endpoint creates the contextual OpenCode session. Ori's package
`auto-apply:info` watches `tools/ori/`; apply on `my-server` installs the timer
and service. The service executes `src/due-today/main.ts` from the live checkout.

Run a check without sending:

```sh
bun run due-today --dry-run --root ~/my
systemctl status ori-due-today.timer
journalctl -u ori-due-today.service -n 30 --no-pager
```
