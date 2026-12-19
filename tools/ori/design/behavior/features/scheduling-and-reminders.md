# Scheduling and reminders

Owns the intent behind todo schedules, reminders and calendar events; completion is owned by [todos.md](todos.md) TDO-03.

A schedule has optional From and By dates, an optional repeat and note. From means the todo cannot be acted on before that date; By is a soft date for surfacing on Due today, not a deadline. A schedule never sends a notification; a reminder is a separate, absolute instant that no schedule change moves, except when completing a repeating todo advances it with the schedule.

## Shared rules

**SCH-01 Dates are local calendar dates.** Today means the acting client's local date. A future From dims the todo; a future By alone neither dims it nor prevents action, and only a missed By is overdue. Why: ORI-05, DEC-37.

**SCH-05 Reminders.** A reminder is one absolute instant, so travel or a time zone change does not move it. A past time is accepted and delivered on the next pass. Completing a non-repeating todo clears the reminder and reopening does not restore it. Why: ORI-04.

**SCH-06 Due and next date.** Due is the earlier of By and the reminder's local date, so a reminder before From still puts a not-yet-actionable todo on Due today. Clients do not show Due as a separate field. Why: DEC-52.

**SCH-07 Delivery is headless.** Reminders and the Due today summary are delivered by scheduled jobs, independent of any client, and delivery never rewrites the todo. Clients show only a reminder's time, never whether it was delivered or is pending. Why: ORI-19.

**SCH-10 Calendar events.** A todo can be time-blocked with Google Calendar events, the only calendar. A booked todo leaves Due today for its event's whole day and returns the next day if still open and due. Removing an event from a todo unlinks it and never changes the calendar.

**SCH-11 Calendar sync is headless.** A job follows moved and deleted events of open booked todos, so a todo is unbooked when its event is deleted. It never creates, moves or deletes calendar events and never changes a schedule: a moved event leaves the todo's schedule where it was.

**SCH-12 Reminders on the device.** A client that can notify on its own device delivers upcoming reminders there, so they arrive on time without a network, and claims them so one reminder notifies once. A claim holds only while the device keeps renewing it, so a lost or silent device never costs a reminder.
