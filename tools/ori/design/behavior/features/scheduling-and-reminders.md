# Scheduling and reminders

Owns todo schedules, quick schedules, repeats, reminders, calendar events, and date display; completion is owned by [todos.md](todos.md) TDO-03.

## State

A schedule has optional From and By calendar dates, an optional repeat and note, and a hidden counter of consecutive Later uses. From means the todo cannot be acted on before that date. By is a soft date for surfacing on Due today, not a deadline. On X means From and By both equal X. From-only never becomes due without a reminder. A reminder is one absolute instant, independent of the schedule: a schedule never sends a notification, and changing the schedule never moves the reminder, except when completing a repeating todo (SCH-09). Non-repeating completion keeps the schedule and clears the reminder. Both kinds of completion reset Later's counter.

## Shared rules

**SCH-01 Dates are local calendar dates.** Today means the acting client's local date and time zone, for quick schedules, forms, repeats, reminder advancement, labels, overdue emphasis, and query predicates. Headless jobs use their host's. A future From produces the scheduled state and dimming. A future By alone neither dims nor prevents action. Only a missed By is overdue. From must be on or before By: forms reject violations, commands clamp, and an externally authored inverted window reads as On By. Why: ORI-05, DEC-37.

**SCH-02 Quick schedules and Later.** Today and Tomorrow set On that date, replacing any window and keeping repeat and note. This weekend sets From to the coming Saturday and By to the coming Sunday, replacing any window and keeping repeat and note; on Saturday From is today, and on Sunday it means On today. Next week sets By to the next Monday strictly after today (the following Monday on a Monday, tomorrow on a Sunday); it clears From for an On schedule, otherwise keeps it, unless From is beyond that Monday, when By becomes From. Later moves By only for a window or by-only schedule, both ends for On, and From for from-only; with no dates it sets On. Its new date is the later of today and the current target plus exponential backoff (two, four, eight days, and so on), never before From. Explicit schedules and completion reset the counter. Every command works on a todo or on every todo in a selection, each with its own counter, and feedback names the resulting date. Every client, the service and the optimistic prediction compute these dates with one rule in `ori-view`, and the tiles' date hints ("by Dec 7") come from it too. Why: DEC-52, DEC-29, ORI-118, ORI-122, ORI-190.

**SCH-03 The schedule form.** Schedule… has the quick choices, a summary of what the schedule means (when the todo is hidden, actionable, and due), Repeat and Note fields, Clear, and Save. Dates start as one date that sets From and By together (On); a split control shows separate From and By, and a join control returns to one. A schedule whose ends differ opens split. From after By is rejected. Repeat accepts SCH-04's forms and shows an example when rejecting; repeat without dates sets On today. Monthly repeats anchored on days 29 to 31 and yearly repeats anchored on February 29 are rejected before saving. Clear removes the whole schedule. On a selection, differing values say Mixed; applying is one undo step. A typed date accepts today, tomorrow, a weekday ("fri", its next occurrence), "next week" (the next Monday after today, the date Next week sets), a month and day ("nov 12", next occurrence when no year), an offset ("in 3 days", "+2w"), or a full date. Why: DEC-29.

**SCH-04 Repeats.** A repeat is daily, weekdays, weekly, weekly on listed days ("weekly mon,thu"), monthly, yearly, or every N days, weeks, months, or years. Its anchor is By when set, otherwise From. Completing advances the anchor by the repeat until it is after the completion date, shifts the other end and the reminder by the same calendar days, and keeps the todo open ([todos.md](todos.md) TDO-03, SCH-09). The repeat itself never changes.

**SCH-05 Reminders.** Reminder… opens a form with a local date and time, Clear, and Save. The reminder is an absolute instant, so travel or a time zone change does not move it. A past time is accepted and delivered on the next delivery pass; the form says so. A todo has at most one reminder. Completing a non-repeating todo clears it and reopening does not restore it; completing a repeating todo advances it (SCH-09). Changing the time, including by advancement or Undo, makes a new delivery; renaming or moving the todo does not. Why: ORI-04.

**SCH-06 Due and next date.** Due is the earlier of By and the reminder's local calendar date. A reminder before From still puts a non-actionable todo on Due today. The next schedule date is From while it is ahead of today, otherwise By, so open windows stay in Upcoming. Queries can filter, sort, and group by it. Clients do not show Due as a separate field. Why: DEC-52.

**SCH-07 Delivery is headless.** A scheduled job on one server delivers reminders as push notifications, independent of any client, except a reminder a device delivers itself and has claimed (SCH-12), which the job records as delivered without sending. A separate job summarizes the Due today page's todos (query results and physical children, in page order) and sends nothing when there are none: titled "Due today" with the count and one `- Title` line per todo, trimmed with `…and N more` to fit Pushover's 1024 characters, plus a link "Ask about these in OpenCode". Jobs judge "today" in their host's time zone (the Due today job uses America/Toronto), so near midnight a client elsewhere can see a different list (SCH-01). Delivery never rewrites the todo. Clients show only a reminder's time, never whether it was delivered or is pending, including one advanced by a repeat. Why: ORI-19.

**SCH-08 Display.** Dates use Today, Tomorrow, Yesterday, short weekdays within the coming week, otherwise month and day. On X shows that date; by-only shows "by Sun"; from-only shows "from Wed" until From is reached, then no label. A future window shows "Wed to Nov 15", and "by Nov 15" once From is reached. Only a missed By is overdue; On and by-only share the same emphasis, with more than color on open todos. Repeats are marked, reminders show their local time, and the drawer shows the note. A booked todo shows a calendar marker with its next event's day and start time, such as "Tue 7:00 PM"; the drawer's Calendar field lists each event with its day and time range (SCH-10). Why: DEC-52.

**SCH-09 Reminders advance with repeating schedules.** When completing a repeating todo advances its schedule (SCH-04), an existing reminder advances with it instead of clearing. It moves forward by the same number of calendar days, keeping its local time of day in the acting client's time zone (SCH-01), including across a daylight saving change; skipped intervals are skipped for it too. It is a new delivery (SCH-05). Nothing else moves a reminder: Today, Tomorrow, Later, the schedule form, Reopen, and other status changes leave it. A headless surface that completes a repeating todo uses its host's time zone (SCH-07). Why: ORI-04, DEC-39.

**SCH-10 Calendar events.** A todo can be linked to Google Calendar events that time-block it; Google Calendar is the only calendar. Block time… opens a form with a date, start time, and end time, defaulting to today, the next half hour, and one hour later; Save creates a timed event on the primary calendar titled like the todo, with a link back to it, and links it. Link event… accepts a Google Calendar event link or ID and links that timed event; all-day events are rejected. A todo may have several events. Linking an event to a todo with neither From nor By schedules it On the event's local date; a dated todo keeps its schedule. A todo is booked while any linked event starts today or later by local date (SCH-01). Due today excludes booked todos: a todo leaves it for its event's whole day and returns the next day if still open and due. Removing an event's drawer row unlinks it and never changes the calendar. Completing a repeating todo clears its events; a non-repeating one keeps them. Undo of Block time or Link event removes the link and any schedule it set; an event Block time created stays in the calendar ([undo-history.md](../patterns/undo-history.md) UND-08).

**SCH-11 Calendar sync is headless.** A scheduled job on one server periodically checks each open booked todo's upcoming events. A moved event takes its new times; a deleted or cancelled event is unlinked, which can end the booking. Events before today are left alone. The job never creates, moves, or deletes calendar events and never changes schedules, so a moved event leaves the todo's schedule where it was. Until the next pass a client can show an event's previous time.

**SCH-12 Reminders on the device.** A client that can notify on its own device delivers the upcoming reminders of open todos there, scheduled from its copy of the workspace, so they arrive on time without a network. It asks for notification permission the first time a reminder is set on it or a todo with an upcoming reminder is opened, never at launch. A notification shows the todo's title and its folder. Opening it opens the todo; its actions are Complete (TDO-03) and Remind in 1 Hour, which sets the reminder (SCH-05) an hour from now. Each reminder the device schedules it also claims, and a claimed reminder is not sent again by the server job (SCH-07), so one reminder notifies once. A claim holds only while the device keeps renewing its claims: when it has not for 6 hours, or did not yet have the reminder before its time, the server job sends it anyway, so a lost or silent device never costs a reminder. A change made elsewhere reaches the device's schedule at its next sync, so until then it can deliver a reminder that was since moved, cleared, or completed. Without permission the device claims nothing and the server job delivers every reminder.

**SCH-13 Clear schedule.** Clear schedule removes a todo's whole schedule, as the schedule form's Clear does (SCH-03): From, By, repeat, note, and Later's counter. The reminder and linked calendar events stay (SCH-05, SCH-10). It is offered wherever Schedule… is, only while a target has a schedule, and works on a todo or every todo in a selection as one undo step. Why: ORI-205.

Quick schedule commands work from any appearance of a todo ([todos.md](todos.md) TDO-14). In a selection, a non-todo makes the command unavailable rather than skipped ([placement-and-ranges.md](../patterns/placement-and-ranges.md) PLC-08).

## Client profiles

### TUI

SCH-03: Ctrl+O in the schedule form sets both dates to the active calendar field (On). The summary shows on one line beneath the fields.

### Web

SCH-03, SCH-05: The schedule form also edits a single todo's reminder, and Save applies both as one undo step. Quick choices show the day each means. The action sheet has one Schedule… row showing schedule, repeat, and reminder.

SCH-10: The calendar chip and drawer event rows open the event in a new tab; rows also offer Copy and Remove.

### Web desktop

SCH-03: Date fields are typed, show the date they mean beneath, and an unreadable date blocks Save (PA-23).

### Web phone

SCH-03: Date fields are native calendar inputs labeled Date, or Start and Do by when split (PA-23).

### iOS

SCH-12: The app is the only client that notifies on its device (PA-55). It schedules the nearest 60 upcoming reminders, since iOS keeps at most 64 pending, at launch, in front, after each sync, after its own writes, and in background refresh, and the rest as they come near. Permission is asked when Save is tapped in the Reminder form or Details opens on a todo with an upcoming reminder. A notification in front shows as a banner.
