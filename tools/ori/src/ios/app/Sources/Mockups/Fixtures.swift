import Foundation

/// Fixture data drawn from the web captures in `designs/web/`.
enum Fixtures {
    static let favourites: [(icon: String, title: String)] = [
        ("sun.max.fill", "today"), ("", "assigned"), ("", "upcoming"), ("", "created"), ("", "in-progress"), ("", "projects"),
    ]

    static let root = MockPage(title: "my", back: ["Ori"], route: [], groups: [MockGroup(entries: [
        .folder("projects"), .folder("areas"), .folder("pages"), .folder("tools"), .folder("views"), .folder("drawer"),
        .file("bun.lock"), MockEntry(title: "package.json", kind: .file, expandable: true), .markdown("ori-ios-sync-test.md"),
    ])])

    static let home = MockPage(title: "home", back: ["Ori", "my", "areas"], route: ["my", "areas"], groups: [MockGroup(entries: [
        .heading("This week"),
        .todo("Fix drawer under sink", summary: [("calendar", "Do by today"), ("text.alignleft", "The left runner came off its track.")]),
        .todo("Fix door on spare room", .scheduled, summary: [("clock", "Starts Saturday, Nov 29"), ("arrow.triangle.branch", "2 sub-items")]),
        .todo("Compare window cleaning quotes", .active, agent: .working, summary: [("circle.fill", "Agent working: Window quotes"), ("bubble.left", "3 comments")]),
        .text("Plumber said Thursday after 2 pm works."),
        .heading("Reference"),
        .folder("bills", summary: [("folder", "2026-09 · 2026-10 · 2026-11")]),
        .folder("renovation", summary: [("folder", "Pick paint colours · paint-colours.md")], children: [
            .todo("Pick paint colours"),
            .markdown("paint-colours.md"),
        ]),
        .markdown("move-in-checklist.md"),
        .link("Home Depot order"),
        .file("floor-plan.pdf"),
    ])], filtered: 4)

    static let today = MockPage(title: "today", back: ["Ori"], route: ["my", "views"], groups: [MockGroup(entries: [
        .todo("Change garbage"),
        .todo("Judging cheat sheet app", .active, expandable: true),
        .todo("Iterating on ori"),
        .todo("playing with tide"),
        .todo("Try the Ori iOS app synced by Tide", .review),
        .todo("Track and reduce memory pressure on my-pc", agent: .working, expandable: true),
    ])], filtered: 1)

    static let created = MockPage(title: "created", back: ["Ori"], route: ["my", "views"], groups: [
        MockGroup(title: "Today", entries: [
            .todo("Change garbage"),
            .todo("Verify my-sync stays green after the tide-rs target cleanup", .scheduled),
        ]),
        MockGroup(title: "Yesterday", entries: [
            .todo("Try the Ori iOS app synced by Tide", .review),
            .todo("playing with tide"),
            .todo("Iterating on ori"),
            .todo("Put feet on bed"),
            .todo("Judging cheat sheet app", .active, expandable: true),
            .todo("Track and reduce memory pressure on my-pc", agent: .working, expandable: true),
            .todo("Fix drawer under sink"),
            .todo("Fix door on spare room", .scheduled),
        ]),
        MockGroup(title: "Nov 21", entries: [
            .todo("Build a structured dataset of the MAG rules", .review, expandable: true),
            .todo("Set up Tide on the Mac", .done),
            .todo("Order more printer paper", agent: .question),
        ]),
    ])

    static let recents: [MockEntry] = [
        .folder("today", location: "views"),
        .todo("Try Claude Max", .blocked, location: "areas › dev"),
        .markdown("intentions.md", location: "areas › routines"),
        .folder("home", location: "areas"),
    ]

    static let claudeResults: [MockEntry] = [
        .todo("Try Claude Max", .blocked, location: "areas › dev"),
        .folder("claude", location: "drawer"),
        .folder("claude", location: "tools › agent › config"),
        .folder("claude-rc", location: "tools"),
        .file("claude-tasker.ts", location: "drawer"),
        .file("claude.ts", location: "tools › agent-limits › src"),
        .markdown("CLAUDE.md", location: "tools › ori › docs › behavior"),
        .markdown("claude-code-tips.md", location: "drawer"),
        .file("claude-background.sh", location: "drawer"),
        .file("claude-cli.ts", location: "tools › agent-limits › src"),
    ]

    static let areas = MockPage(title: "areas", back: ["Ori", "my"], route: ["my"], groups: [MockGroup(entries: [
        .folder("planning", summary: [("", "Decide which planning ideas to try · notes/ · share-the-findings")]),
        .folder("routines", summary: [("", "Intentions report: 2 of 3 met · Intentions report: 3 in progress · Try weekly intentions")]),
        .folder("garden", summary: [("", "Plant spring bulbs · Order compost · Repair the fence")]),
        .folder("home", summary: [("", "Make keyboard slide less · hang wreath · Replace smoke detector batteries · Fix drawer under sink")]),
        .folder("health", summary: [("", "stretching-routine · Book a checkup · Try a new running route")]),
        .folder("career", summary: [("", "Update the portfolio · Outline a talk proposal")]),
        .folder("dev", summary: [("", "Build one shared API for my apps · Add a dark theme · Refactor sync")]),
        .folder("hobbies", summary: [("", "Finish the jigsaw puzzle · Try a new recipe · Book a pottery class")]),
        .folder("friends", summary: [("", "Plan the picnic · Call a friend on Sunday")]),
        .folder("finance", summary: [("", "Review the monthly budget · Update the expenses spreadsheet")]),
        .todo("Plan 2027 goals", summary: [("", "Do by Dec 31")]),
        .markdown("README.md", location: nil),
    ])])

    static let views = MockPage(title: "views", back: ["Ori", "my"], route: ["my"], groups: [MockGroup(entries: [
        .folder("today"), .folder("assigned"), .folder("upcoming"), .folder("created"), .folder("in-progress"), .folder("projects"), .folder("agents"),
    ])])

    static let agents = MockPage(title: "agents", back: ["Ori", "my", "views"], route: ["my", "views"], groups: [], error: "The query uses the field “session.state”, which this server no longer knows.")

    static let groceries = MockPage(title: "Groceries", back: ["Ori", "ws", "notes"], route: ["ws", "notes"], groups: [MockGroup(entries: [
        .text("Oat milk"), .text("Coffee beans"), .todo("Pick up bread on the way home"),
    ])], section: true)

    static let comments: [MockComment] = [
        MockComment(text: "Asked to block this on its subtask. Set blocked on areas/dev/try-claude-max/continue-on-claude-max-plan; cleared any review ask.", author: "Claude Max subtask dependency", date: "Nov 10"),
        MockComment(text: "Assigned agent", author: nil, date: "Nov 10"),
        MockComment(text: "Default model is Sonnet", author: "Claude Max trial and model migration", date: "Nov 3"),
    ]

    static let recentContainers: [MockEntry] = [
        .folder("dev", location: "areas"),
        .folder("renovation", location: "areas › home"),
        .folder("drawer", location: "my"),
        .todo("Try Claude Max", .blocked, location: "areas › dev"),
    ]

    static let containers: [MockEntry] = [
        .folder("my"),
        .folder("areas", location: "my"),
        .folder("bills", location: "areas › home"),
        .folder("garden", location: "areas"),
        .folder("health", location: "areas"),
        .todo("Fix door on spare room", .scheduled, location: "areas › home"),
        .folder("career", location: "areas"),
        .folder("planning", location: "areas"),
    ]

    static let intentions = """
        # Intentions

        Things I intend to do a set number of times within a period. An intention has a count and an end date, and it expires when the period ends: nothing rolls over. Standing floors with no end date are monitors in [Observe](https://example.com), and things to keep doing are [habits](habits.md).

        One line per intention: what, the period, the target, and what counts it. The counter is either an Observe metric ID or the path of a sessions file with one `- YYYY-MM-DD` line per day.

        ## This week

        - Puzzle twice. 2026-11-16 to 2026-11-22. Target 2. Counted by `areas/hobbies/finish-the-puzzle/sessions.md`.
        - Work out at home twice. 2026-11-16 to 2026-11-22. Target 2. Counted by `home-workouts`.
        - Call a friend once. 2026-11-16 to 2026-11-30. Target 1.
        """

    static let sleepHTML = """
        <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        body{margin:0;font-family:-apple-system,sans-serif;background:#f4f4f7;color:#1f2160}
        header{display:flex;align-items:center;gap:14px;padding:16px 20px;background:#fff;border-bottom:1px solid #e3e3ea}
        .moon{width:60px;height:60px;border-radius:50%;border:5px solid #eee;display:grid;place-items:center;font-size:28px}
        h1{margin:0;font-size:30px}.sub{color:#777;font-size:15px}
        .save{margin-left:auto;background:#1f2160;color:#fff;border-radius:20px;padding:10px 18px;font-weight:700}
        .card{background:#fff;margin:16px 20px;border-radius:14px;border:1px solid #e3e3ea;padding:18px;text-align:center}
        .run{color:#2e8b3a;font-weight:700}.timer{font-size:58px;font-weight:800;margin:4px 0 14px}
        .row{display:flex;gap:12px}.btn{flex:1;border-radius:24px;padding:13px;font-weight:700;border:1px solid #ddd}
        .go{background:#3bb54a;color:#fff;border-color:#3bb54a}.left{text-align:left}
        label{display:block;font-size:12px;font-weight:700;color:#777;letter-spacing:.06em;margin-top:14px}.v{font-size:22px;margin-top:4px}
        .pill{flex:1;text-align:center;border:1px solid #ddd;border-radius:22px;padding:10px;font-weight:700;color:#777}
        .on{background:#effbf0;color:#3bb54a;border-color:#bfe6c3}
        </style></head><body>
        <header><div class="moon"><svg width="30" height="30" viewBox="0 0 24 24"><path d="M20 15A8 8 0 1 1 9 4a7 7 0 0 0 11 11z" fill="none" stroke="#7b5cd6" stroke-width="2"/></svg></div><div><h1>Sleep</h1><div class="sub">Timer or manual entry</div></div><div class="save">Save</div></header>
        <div class="card"><div class="run">Running since 9:55 PM</div><div class="timer">00:32</div><div class="row"><div class="btn">Cancel</div><div class="btn go">Stop &amp; Save</div></div></div>
        <div class="card left"><div class="row"><div style="flex:1"><label>START</label><div class="v">9:55 PM</div></div><div style="flex:1"><label>END</label><div class="v">10:27 PM</div></div></div>
        <label>TYPE</label><div class="row" style="margin-top:8px"><div class="pill on">Nap</div><div class="pill">Night sleep</div></div>
        <label>NOTES</label><div class="v" style="color:#bbb">Optional</div></div>
        </body></html>
        """

    static let trash: [(day: String, entries: [(entry: MockEntry, how: String, time: String)])] = [
        ("Yesterday", [
            (.markdown("untitled-3.md", location: "views › today"), "Cut", "5:07 PM"),
            (.markdown("later.md", location: "views › today"), "Cut", "5:07 PM"),
            (.folder("picnic-plan", location: "views › today"), "Cut", "5:07 PM"),
            (.markdown("untitled-4.md", location: "views › today"), "Cut", "5:07 PM"),
            (.markdown("play-phone.md", location: "views › today"), "Cut", "5:07 PM"),
        ]),
        ("Nov 20", [
            (.todo("Return the borrowed ladder", .done, location: "areas › home"), "Removed", "8:12 AM"),
            (.file("old-floor-plan.pdf", location: "areas › home › renovation"), "Removed", "7:58 AM"),
        ]),
    ]
}
