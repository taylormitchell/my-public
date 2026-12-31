# Ori Queries

This reference owns the current query language, indexed fields, and evaluation
mechanics. Intended query interactions belong to [Queries](../design/behavior/features/queries.md)
and [Search and visibility](../design/behavior/features/search-and-visibility.md) in the
behavior catalogue. Parser compatibility here does not define manual todo states.

Any folder or todo can have a query: its metadata contains a `query` expression
and optional `order` field. Any folder or todo, with or without a query, can also
hold `sort` and `group` fields for its listing, set with `/listing/update` along
with `query`; a plain folder's item exposes them in its `frontmatter`, and its
unplaced children list in the `sort`. The exact parser and
evaluator live in [`src/server/query.ts`](../src/server/query.ts).

## Predicates

A query is a whitespace-separated list of predicates combined with AND:

```text
type:todo status:ready schedule.by<=today
```

Supported operators are `:`, `!=`, `<`, `<=`, `>`, and `>=`. Prefix a predicate
with `-` to negate it:

```text
type:todo -status:done
```

Fields are validated against `QUERY_FIELDS` in `src/shared/filter.ts`:
`type`, `path`, `name`, `title`, `id`, `description`, `status`, `createdAt`,
`completedAt`, `activityAt`, `touchedAt`, `openedAt`, `upvotes`, `assignee`, `next`, `url`, `links`, `author`, `tag`, `about`, `schedule`,
`schedule.from`, `schedule.by`, `schedule.next`, `schedule.repeat`, `schedule.description`, `schedule.laterCount`,
`reminder.at`, `blocked.reason`, `blocked.by`, `review.ask`, `query`, `sort`,
`group`, `order`, and the derived and relationship fields below.
Unknown fields are errors, including arbitrary metadata paths, when an expression, sort or group is written or evaluated. A saved view that an older engine reads is the exception: its unknown `sort` keeps the default order, its unknown `group` leaves the page ungrouped, and an unknown term of its `query` is dropped, so it filters nothing. The listing and `/query/get` carry `notices`, one line such as "This view uses touchedAt, which this app version doesn't know yet" for each field, which clients show as a small note. Stored unknown
metadata is preserved, but is not thereby an available query field. Tags and
checklists are retired: field paths containing either `tags` or `checklist`
are rejected, including nested paths, in predicates, sort, group, and field
access. Query evaluation never rewrites those stored values.

Values are compared as strings. `today`, `today+Nd` and `today-Nd` resolve to the
acting client's calendar date plus or minus N calendar days in `YYYY-MM-DD` form, for example `schedule.next<=today+7d`. There is no quoting or OR
syntax. Every malformed token or unknown field raises an error naming the
token; no part of an invalid expression is silently dropped. An empty expression
matches all indexed target items. Boolean flags accept `true` or `false`.
Relationship predicates accept only `:` with optional `-` negation.

Todos also expose a derived `due` field: the earlier of `schedule.by` and the
calendar date of the instant in `reminder.at`, converted to the acting client's
time zone. This allows `due<=today` to include both scheduled
and reminded todos without adding OR syntax.

Todos also expose the derived boolean fields `blocked`, `review`, and `actionable`:

```text
type:todo blocked:true
type:todo review:true
type:todo status:review
type:todo actionable:true
```

`blocked` is true when the todo has a blocked reason or names a blocker todo
whose status is not terminal. `actionable` is true when the todo's status is
`ready` or `active`, it is not blocked or awaiting review, and `schedule.from` is absent or not later than
today. Future by-only todos remain actionable. These fields are computed from the indexed snapshot; changes to a
blocker's status are evaluated from the new snapshot without a dependent rewrite.

`review` is true exactly when `review.ask` is set. The current evaluator projects
that state as `status:review` instead of the stored status for status predicates.
The stored status is not changed by query evaluation.

Todos also expose the derived booleans `scheduled` (either `schedule.from` or `schedule.by` is set)
and `reminder` (a `reminder.at` is set), `booked` (a linked calendar event in `events`
starts today or later, by local date in the query's time zone; see
[SCH-10](../design/behavior/features/scheduling-and-reminders.md)), and `assigned`, true when the todo has
an assignee URI in `.ori.json`. Done and closed todos keep their assignee, so a
view of agent work in progress excludes them:

```text
type:todo assigned:true -status:done -status:closed
```

Todos expose `owner`, a free-form nullable string, and `owned`, true when an
owner string is stored (including an empty string). `owner:nightly-checks`
matches that exact owner. `type:todo owned:false` or `type:todo -owned:true`
matches todos with no owner. Owner values containing whitespace are stored
unchanged but cannot be expressed as one query token in this language.

Presence is indexed from metadata; live agent state is hydrated on results but
is not queryable. `assignee:<URI>` matches a specific agent identity. To see open
agent work by what each agent is doing, group by it instead: a saved
`group: "agent"` with `sort: "-activityAt"` (see Order And Grouping).

There is no `agent:` predicate, by choice (ORI-189). The engine evaluates a query
over the index on whichever host answers it (my-server for the web and the
desktop app, the phone's own engine through `RoutingTransport`), and live state
exists only after hydration by whoever reaches OpenCode, mostly my-pc. Filtering
on the client after hydration would make a saved query mean something different
in each client, the CLI and the SDK, and would break facet counts, manual order
and fill (QRY-13); evaluating it on the host would make every such query wait on
OpenCode. Grouping is presentation, so it can use the hydrated state.

Two more derived booleans describe an item's place in the tree. `dot` is true
when any segment of the path starts with `.`; for a directory entry that is a
symlink, it reads the link's own path, not the target's. `log` is true for an
old-format comment folder, a `log` directory.

```text
-dot:true -log:true
```

`directory:<path>` matches target identities placed in the named directory. A
missing or non-directory path is an error rather than an empty or broad result.

`linked-from:<path>` matches target identities linked from the named page's
Markdown content. For a directory page this includes its rendered text items;
for any directory it also includes its `README.md`, when present.
It does not include links in descendant pages. Both normal Markdown links and
wiki links match. A missing path is an error.

Symlink placements are excluded from query results and workspace facet counts;
their target items are indexed under their own identities and match once.
Directory predicates resolve symlink placements to those target identities.

`activityAt` is a derived timestamp on todos: the latest of `createdAt`, `completedAt`, the modification time of the todo's metadata file, and the time of its newest comment in either comment folder. It is kept in the index, so a comment added through the API or arriving by Git moves it; other items have no value. `type:todo activityAt>=today-7d` finds what moved in the last week.

`touchedAt` is the later of a todo's `activityAt` and the last activity of the agent session it is assigned to (its `assignee`): "last touched", counting an agent at work on the todo as well as changes to it. Session `links` do not count, since a long-lived session linked from many todos would move them all whenever it runs. Other items have no value. `type:todo -status:done -status:closed` sorted `-touchedAt` lists open work by when anything last happened to it (`views/recent`).

Unlike live agent state (above), session activity is stored, so every engine evaluates `touchedAt` the same way and it can be filtered, sorted, grouped and pinned like any field (ORI-192). The Ori service (`recordAgentActivity` in `src/server/plugin-jobs.ts`) records, every five minutes, when each assignee of an open todo was last active (the link provider's `activityAt`; for OpenCode the session's `time.updated`), for the assignees whose provider says this host owns them (for OpenCode, the host an OpenCode connection names as its `host`, `ori-api` on my-pc), in `.ori/agent-activity/<host>.json`, `{"assignees": {"<assignee URI>": "<ISO time>"}}`. Files from before keyed it by session id (`{"sessions": {"ses_…": …}}`) and the engine still reads those. It keeps only current assignees and writes only when a time moved, so an idle workspace writes nothing and an active one about once per five minutes. The file syncs like any other, through Tide to my-server, the Mac and the phone, and the engine reads every file in the folder again whenever one changes, taking the newest time per assignee, without reindexing; so `touchedAt` lags agent activity by up to five minutes plus sync.

`openedAt` is when the user last opened an item's page in an Ori client, on any device, for items of every type; one never opened has no value. It is recorded by the clients, never by a read, so agents, scripts and the pages a client loads by itself do not move it: the web posts `/opened` when its user goes to a page or loads one by its address (not on a reload, a resumed page or in a browser a script drives), and the native apps when a page opens (not for a Mac tab restored at launch, or in the iOS simulator). Editing an open page does not move it again, and a renamed or moved item has no value until it is opened at its new path. A saved view of recent files is `type:document openedAt>=today-30d` sorted `-openedAt`.

The engine keeps each device's 300 latest in `.ori/cache/opened/<device>.json` (`{"opened": {"<path>": "<ISO time>"}}`), written on every open, and copies that file to `.ori/opened/<device>.json`, which syncs, at most once per five minutes: the first query after that does it. Every engine reads both folders again when a file in them changes and takes the newest time per path, without reindexing (`core/ori-data/src/agent_activity.rs`). So an open shows at once on the device it happened on, and elsewhere within about five minutes of the next query there. Opens in a browser are the server's, in its host's file.

`type:document` matches every file a person reads, by its name: notes, web pages, tables, plain text, pictures, PDFs, audio and video. It leaves out code, data, folders, links, comments, decisions and `.todo.md` files. Engines from before 2026-12-31 know neither: they drop the `openedAt` term, and find nothing for `type:document`.

## Decisions

Decisions ([decisions contract](../design/behavior/features/decisions.md)) are `*.decision.md` files with `type: "decision"`. Their item carries `decision` (the body parsed by `core/ori-view/src/decision.rs`: context, questions, options with `recommended` and `chosen`, notes), and a todo carries `openDecisions`, the number of open decisions among its entries, which the index refreshes when one of them changes. `status`, `author`, `answeredAt` and `deliveredAt` read the frontmatter, so `type:decision status:open` is the open ones and `type:decision status:answered answeredAt>=today-7d` what was answered this week. Answering goes through `/decision/update` (the `decide` mutation, which edits the file text with `ori_view::decision::apply`). Delivery is `deliverDecisions` in `src/server/plugin-jobs.ts`, run every 15 seconds by the Ori service: it queries answered decisions of the last two weeks with an author and no `deliveredAt` or `deliveryError`, and for each whose author URI a link provider can `send` to, sends the answer through that provider from the host that provider says owns the thing (for OpenCode, the host an OpenCode connection names as its `host`, `ori-api` on my-pc; the message ID is `decisionMessageId(id, answeredAt)`), and records `deliveredAt`.

## Comments

Comments ([comments contract](../design/behavior/features/comments.md)) are indexed items
with `type: "comment"`. A query returns comments only when its expression has a
positive `type:comment` predicate, so every other query, and workspace facet
counts, ignore them:

```text
type:comment tag:decision
type:comment author:opencode://session/ses_abc123
type:comment path:notes about:plan.md
```

`author`, `tag`, and `about` read the comment's frontmatter; `author` compares
normalized identity URIs like `assignee`. A comment's `path` field is its
directory's path, since its own path names storage. Comments sort and group by
`createdAt`, which falls back to the time in the file name when the frontmatter
has none. The workspace `hidden` and `filter` expressions never drop or fold a
comment result. A comment result's own path is `<dir>/.ori/comments/<name>`, or
`<dir>/log/<name>` for an old-format comment.

## Acting-client dates

`schedule.next` is a derived calendar date: From when From is ahead of today, otherwise By. It works for predicates, sort and group, keeping open windows in Upcoming. A passed from-only schedule has no next date. For planning, `schedule.from>=today-7d schedule.from<=today` finds recently available work. `due` ignores From, so from-only work is never due without a reminder; a reminder before From can surface a non-actionable todo. Legacy stored `date` is read as equal From/By; new writes use only the two ends. An inverted window reads as On By. See [Scheduling](../design/behavior/features/scheduling-and-reminders.md).

`QueryDateContext` is an optional plain object with `asOf?: string` (a calendar
date in `YYYY-MM-DD`) and `timeZone?: string` (an IANA time zone). Server query,
facet, sorting, field evaluation, and visibility helpers accept this as their
last argument. `queryMatches` accepts it after the optional relations argument.
`getQuery` accepts it after the visibility argument. Interactive callers supply
both values; omitted context uses the current date and time zone of the host for
headless evaluation. If only a time zone is supplied, today is the current date
in that zone. `asOf` controls today, not the reminder instant: due always converts
the saved instant to a calendar date in `timeZone` (or the host zone when omitted).

## Order And Grouping

`sort` names a validated field; prefix it with `-` for descending order. Missing values sort
after present values. A folder or todo with a query uses the same `order` array as every directory:
own entries are exact filenames, and result references are `/workspace/path`.
The slash marks a workspace reference, never an OS absolute path. Slots own exact
positions; unknown names, missing items and nonmatching references are ignored.
Anything unplaced comes first: own entries by normal directory order, then
matches by the sort; placed items follow in their recorded order. Own entries that also match appear only once, as entries.

Reordering snapshots the combined arrangement lazily, including newly matching
items. Reads never normalize metadata. Reorders preserve hidden, filtered and
temporarily nonmatching slots. Rename and move rewrite workspace references.
`/query/order/clear` (also the existing CLI clear command) removes slash-prefixed
result slots and preserves the relative order of all own-entry names. This returns
results to the sort, above the own entries. `/query/remove` removes a
folder's or todo's `query` and its result slots in one undo step, keeping `sort`,
`group`, and the own-entry order. See
[the explicit migration](../todos/move-todo-and-query-metadata-into-orijson/query-order-migration.md) for the old two-array format.

`group` names a validated field that is the saved default for the clients' Group by.
It does not change the query's one list or its `order`: a client regroups the list under
group headings for display, following `sort` when it sorts on the same field. Group
headings are UI projections, not filesystem entries. `group: "createdAt"` groups timestamps by local calendar
day; use `sort: "-createdAt"` to show the newest days and todos first. `activityAt`, `touchedAt` and `openedAt` group and sort the same way. The
saved group may also name one of the clients' own groupings, `attention`,
`agent`, `status`, `type` or `parent`, which group the same way as Group by's
of that name ([LAY-20](../design/behavior/features/layouts.md)); the server
returns no groups for those. `agent` groups by the live state of each row's
session (Working, Needs you, Failed, Idle, Unknown, No session), which
`ori-view` reads from the hydrated items, so a page regroups when the clients'
live refresh reloads them. Group
projection, actor-zone creation-day conversion, and confining a reorder to one
group are client responsibilities; the server returns the validated field and
pinned result order and accepts any reorder within the one list.

## Visibility

Two workspace expressions in `.ori/settings.json` decide what a view shows.
Each is a predicate list in the query language above, and each judges a
directory entry by its link target when it has one.

`hidden` partitions non-matching entries into `hiddenPaths`; callers can request
their inclusion. The default is `-dot:true -log:true`.

`filter` runs on what `hidden` leaves and reports non-matching entries in
`filteredPaths`.
The default is `-status:done -status:closed -status:completed`.

Both are distinct from Ori's explicit ignore rules, which exclude entries before
indexing; Git's `.gitignore` does not affect visibility. Settings store the
joined predicate expression and can also be edited directly. `POST /facets`
returns field/value counts, scoped to a saved query's result when `queryPath`
is given. Picker commands and reveal behavior belong to
[Search and visibility](../design/behavior/features/search-and-visibility.md).

## Consistency

Queries read one versioned snapshot from `.ori/cache/index.sqlite`; they do not
crawl the live filesystem for every evaluation. Changes made through Ori are
query-visible immediately. Changes made outside Ori become visible at the next
catch-up: a commit (for example a my-sync pull) within about a second of the
next request, an uncommitted edit within about 30 seconds. Direct item reads
remain live. Jump and picker search rank the paths in the same snapshot. The
index is disposable derived state; the filesystem remains the source of truth.

`ori index status` shows the index state, `ori index refresh` catches up now
(including uncommitted edits), and `ori index rebuild` rebuilds it from a full
walk.
