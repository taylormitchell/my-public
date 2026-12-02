import SwiftUI

/// Native design mockups of Ori's phone screens over fixture data. `-mockup <name>` shows one in place of the app and `-mockupDark YES` forces dark mode; `UITests/MockupCaptures.swift` opens the menus and swipes a launch argument can't.
struct Mockup: View {
    let name: String

    var body: some View {
        screen.preferredColorScheme(UserDefaults.standard.bool(forKey: "mockupDark") ? .dark : .light)
    }

    @ViewBuilder private var screen: some View {
        switch name {
        case "home": HomeMockup()
        case "root": PageMockup(page: Fixtures.root)
        case "folder": PageMockup(page: Fixtures.home)
        case "composer": PageMockup(page: Fixtures.home, composing: true)
        case "todo": TodoMockup()
        case "details": TodoMockup(field: "")
        case "schedule": TodoMockup(field: "Schedule")
        case "blocked": TodoMockup(field: "Blocked")
        case "reminder": TodoMockup(field: "Schedule/Reminder")
        case "description": TodoMockup(field: "Description")
        case "today": PageMockup(page: Fixtures.today)
        case "created": PageMockup(page: Fixtures.created)
        case "search": SearchMockup(query: "")
        case "search-results": SearchMockup(query: "claude")
        case "comments": TodoMockup(comments: true)
        case "comment": CommentPageMockup()
        case "add-comment": TodoMockup(comments: true).mockSheet(detents: [.medium, .large]) { AddCommentSheet() }
        case "more": TodoMockup().mockSheet { CommandSheet() }
        case "message-agent": TodoMockup().mockSheet(detents: [.fraction(0.55), .large]) { MessageAgentSheet() }
        case "select": PageMockup(page: Fixtures.home, selected: ["Fix drawer under sink", "Compare window cleaning quotes"])
        case "move": PageMockup(page: Fixtures.home).mockSheet { MoveSheet() }
        case "cards": PageMockup(page: Fixtures.areas, layout: .cards)
        case "icons": PageMockup(page: Fixtures.areas, layout: .icons)
        case "filter": PageMockup(page: Fixtures.today).mockSheet { FilterSheet() }
        case "markdown": MarkdownMockup()
        case "markdown-edit": MarkdownMockup(editing: true)
        case "quick-note": MarkdownMockup(quickNote: true)
        case "html": HTMLAppMockup()
        case "database": DatabaseMockup()
        case "settings": HomeMockup().mockSheet { SettingsSheet() }
        case "help": HomeMockup().mockSheet { HelpSheet() }
        case "trash": TrashMockup()
        case "new-query": PageMockup(page: Fixtures.views).mockSheet { NewQuerySheet() }
        case "query-error": PageMockup(page: Fixtures.agents)
        case "section": PageMockup(page: Fixtures.groceries)
        default: ContentUnavailableView("No mockup named \(name)", systemImage: "questionmark.square.dashed")
        }
    }
}

// MARK: Fixtures model

enum MockKind {
    case folder, file, markdown, link, database, text
    case heading(level: Int)
    case todo(TodoState, agent: AgentState?)
}

struct MockEntry: Identifiable {
    let id = UUID()
    var title: String
    var kind: MockKind
    var expandable = false
    var location: String? = nil
    var summary: [(symbol: String, text: String)] = []
    var children: [MockEntry] = []

    static func folder(_ title: String, location: String? = nil, summary: [(symbol: String, text: String)] = [], children: [MockEntry] = []) -> MockEntry {
        MockEntry(title: title, kind: .folder, expandable: true, location: location, summary: summary, children: children)
    }
    static func todo(_ title: String, _ state: TodoState = .ready, agent: AgentState? = nil, expandable: Bool = false, location: String? = nil, summary: [(symbol: String, text: String)] = []) -> MockEntry {
        MockEntry(title: title, kind: .todo(state, agent: agent), expandable: expandable, location: location, summary: summary)
    }
    static func file(_ title: String, location: String? = nil) -> MockEntry { MockEntry(title: title, kind: .file, location: location) }
    static func markdown(_ title: String, location: String? = nil) -> MockEntry { MockEntry(title: title, kind: .markdown, expandable: true, location: location) }
    static func link(_ title: String) -> MockEntry { MockEntry(title: title, kind: .link) }
    static func database(_ title: String) -> MockEntry { MockEntry(title: title, kind: .database, expandable: true) }
    static func heading(_ title: String, level: Int = 1) -> MockEntry { MockEntry(title: title, kind: .heading(level: level)) }
    static func text(_ title: String) -> MockEntry { MockEntry(title: title, kind: .text) }

    var isTodo: Bool {
        if case .todo = kind { return true }
        return false
    }

    var dimmed: Bool {
        if case .todo(let state, let agent) = kind { return agent == nil && [.blocked, .scheduled, .backlog].contains(state) }
        return false
    }
}

struct MockGroup: Identifiable {
    let id = UUID()
    var title: String? = nil
    var entries: [MockEntry]
}

/// A page: `back` is the navigation stack beneath it (Back), `route` its ancestors in the workspace (Up). They differ when the page was reached from a favourite.
struct MockPage {
    var title: String
    var back: [String]
    var route: [String]
    var groups: [MockGroup]
    var filtered = 0
    /// A heading zoomed into (NAV-07): its interval as a page, with the heading's commands in `···`.
    var section = false
    /// Why the query could not run (ASY-09); the page shows it in place of results.
    var error: String? = nil
}

enum MockLayout {
    case document, cards, icons
}

struct MockComment: Identifiable {
    let id = UUID()
    var text: String
    var author: String?
    var date: String
}

// MARK: Rows

/// One entry as a row of a document page: glyph column, title, and a trailing disclosure that expands it in place (DIS-02).
struct MockRow: View {
    let entry: MockEntry
    var expanded = false
    var disclosure = true

    var body: some View {
        switch entry.kind {
        case .heading(let level):
            HStack {
                Text(entry.title).font(level <= 1 ? .title2.bold() : .title3.bold())
                Spacer()
                Disclosure(open: true)
            }
            .padding(.top, 10)
        case .text:
            Text(entry.title)
        default:
            HStack(spacing: 12) {
                MockGlyph(entry: entry)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.title)
                        .lineLimit(2)
                        .foregroundStyle(entry.dimmed ? .secondary : .primary)
                    if let location = entry.location {
                        Text(location)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.head)
                    }
                }
                Spacer(minLength: 0)
                if disclosure && entry.expandable { Disclosure(open: expanded) }
            }
            .frame(minHeight: 32)
        }
    }
}

struct MockGlyph: View {
    let entry: MockEntry
    var interactive = true

    var body: some View {
        Group {
            switch entry.kind {
            case .todo(let state, let agent):
                if interactive {
                    GlyphMenu(title: entry.title, state: state, agent: agent)
                } else {
                    TodoGlyph(state: state, agent: agent).foregroundStyle(entry.dimmed ? .secondary : .primary)
                }
            case .folder: Image(systemName: "folder.fill").foregroundStyle(.tint)
            case .markdown: Image(systemName: "doc.text").foregroundStyle(.secondary)
            case .file: Image(systemName: "doc").foregroundStyle(.secondary)
            case .link: Image(systemName: "arrow.up.right.square").foregroundStyle(.tint)
            case .database: Image(systemName: "cylinder.split.1x2").foregroundStyle(.tint)
            case .heading, .text: EmptyView()
            }
        }
        .frame(width: 28)
    }
}

/// A todo's glyph: a tap completes or reopens it, press and hold opens the status chooser (TDO-03, TDO-04, PA-05).
struct GlyphMenu: View {
    let title: String
    let state: TodoState
    var agent: AgentState? = nil
    var status: TodoState? = nil
    var size: CGFloat = 22
    var dims = true

    var body: some View {
        Menu {
            Picker("Status", selection: .constant(status ?? (TodoState.settable.contains(state) ? state : .ready))) {
                ForEach(TodoState.settable, id: \.self) { option in
                    Label(option.label, systemImage: option.symbol).tag(option)
                }
            }
            .pickerStyle(.inline)
        } label: {
            TodoGlyph(state: state, agent: agent, size: size)
                .foregroundStyle(dims && agent == nil && [.blocked, .scheduled, .backlog].contains(state) ? .secondary : .primary)
                .frame(width: max(28, size + 4), height: max(32, size + 4))
                .contentShape(Rectangle())
        } primaryAction: {}
        .menuStyle(.button)
        .buttonStyle(.plain)
        .accessibilityLabel(agent?.rawValue.capitalized ?? state.label)
        .accessibilityIdentifier("glyph-\(title)")
    }
}

/// A settings-style field icon.
struct FieldIcon: View {
    let symbol: String
    let color: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 28, height: 28)
            .background(color, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

struct Chip: View {
    let symbol: String
    let text: String
    var tint: Color? = nil
    var dot: Color? = nil

    var body: some View {
        Label {
            Text(text)
        } icon: {
            if let dot {
                Circle().fill(dot).frame(width: 8, height: 8)
            } else {
                Image(systemName: symbol).imageScale(.small)
            }
        }
        .font(.subheadline)
        .lineLimit(1)
        .foregroundStyle(tint ?? .primary)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color(.tertiarySystemFill), in: Capsule())
    }
}

/// Lays children out in lines, wrapping at the proposed width.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(proposal.width ?? .infinity, subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, point) in zip(subviews, arrange(bounds.width, subviews).points) {
            view.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: ProposedViewSize(width: bounds.width, height: nil))
        }
    }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (points: [CGPoint], size: CGSize) {
        var points: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + size.width > width {
                x = 0
                y += line + spacing
                line = 0
            }
            points.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return (points, CGSize(width: widest, height: y + line))
    }
}

// MARK: Row actions

extension View {
    func mockRowActions(_ entry: MockEntry) -> some View { modifier(RowActions(entry: entry)) }
}

/// Press and hold on a row opens its context menu (CMD-02, PA-02) with the row's summary as the preview (PA-44); swipes carry the commonest commands.
struct RowActions: ViewModifier {
    let entry: MockEntry

    func body(content: Content) -> some View {
        content
            .contextMenu { RowMenu(entry: entry) } preview: { RowPreview(entry: entry) }
            .swipeActions(edge: .trailing) {
                Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
                Button {} label: { Label("Move", systemImage: "folder") }.tint(.indigo)
                if entry.isTodo {
                    Button {} label: { Label("Schedule", systemImage: "calendar") }.tint(.orange)
                }
            }
            .swipeActions(edge: .leading) {
                if entry.isTodo {
                    Button {} label: { Label("Today", systemImage: "sun.max.fill") }.tint(.yellow)
                }
            }
    }
}

/// A row's commands: the type's tiles as a control group, then the commands every row has (the TILES table in `src/web/lib/phone-menu.ts`).
struct RowMenu: View {
    let entry: MockEntry

    var body: some View {
        switch entry.kind {
        case .todo:
            ControlGroup {
                Button {} label: { Label("Today", systemImage: "sun.max") }
                Button {} label: { Label("Tomorrow", systemImage: "sunrise") }
                Button {} label: { Label("Later", systemImage: "arrow.right") }
            }
            Button {} label: { Label("Schedule…", systemImage: "calendar") }
        case .heading:
            ControlGroup {
                Button {} label: { Label("Edit Text", systemImage: "pencil") }
                Button {} label: { Label("Fold", systemImage: "chevron.up.chevron.down") }
                Button {} label: { Label("Zoom In", systemImage: "arrow.up.left.and.arrow.down.right") }
            }
            Button {} label: { Label("Add to Section", systemImage: "plus") }
        case .text:
            ControlGroup {
                Button {} label: { Label("Edit Text", systemImage: "pencil") }
                Button {} label: { Label("Make Todo", systemImage: "checklist") }
                Button {} label: { Label("Copy Text", systemImage: "doc.on.clipboard") }
            }
        case .folder:
            ControlGroup {
                Button {} label: { Label("Open", systemImage: "arrow.up.forward.square") }
                Button {} label: { Label("Add Inside", systemImage: "plus") }
                Button {} label: { Label("Favourite", systemImage: "star") }
            }
        case .link, .database:
            ControlGroup {
                Button {} label: { Label("Open", systemImage: "arrow.up.forward.square") }
                Button {} label: { Label("Reveal Target", systemImage: "folder") }
            }
        case .file, .markdown:
            ControlGroup {
                Button {} label: { Label("Open", systemImage: "arrow.up.forward.square") }
                Button {} label: { Label("Show as Content", systemImage: "doc.plaintext") }
                Button {} label: { Label("Copy Text", systemImage: "doc.on.clipboard") }
            }
        }
        Section {
            Button {} label: {
                Label("Message Agent…", systemImage: "bubble.left.and.text.bubble.right")
                Text("New session")
            }
            Button {} label: { Label("Select", systemImage: "checkmark.circle") }
            Button {} label: { Label("Rename", systemImage: "pencil.line") }
            Button {} label: { Label("Copy", systemImage: "doc.on.doc") }
            Button {} label: { Label("Move To…", systemImage: "folder") }
            Button {} label: { Label("More…", systemImage: "ellipsis.circle") }
        }
        Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
    }
}

struct RowPreview: View {
    let entry: MockEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                MockGlyph(entry: entry, interactive: false)
                Text(entry.title).font(.headline)
            }
            ForEach(entry.summary.indices, id: \.self) { index in
                Label(entry.summary[index].text, systemImage: entry.summary[index].symbol)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(16)
        .frame(width: 340, alignment: .leading)
    }
}

// MARK: Page chrome

/// A navigation stack already pushed down to the mocked page, so it shows the real back button.
struct MockStack<Content: View>: View {
    let back: [String]
    let content: Content
    @State private var path: [Int]

    init(back: [String], @ViewBuilder content: () -> Content) {
        self.back = back
        self.content = content()
        _path = State(initialValue: Array(1 ..< back.count + 1))
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if back.isEmpty { content } else { Color.clear.navigationTitle(back[0]) }
            }
            .navigationDestination(for: Int.self) { level in
                if level == back.count { content } else { Color.clear.navigationTitle(back[level]) }
            }
        }
    }
}

extension View {
    /// An opened folder or query: an inline large title beside Back, the route as subtitle and title menu (NAV-04, PA-18), view options, and New in the bottom toolbar (NEW-02). `selected` turns on selection mode (INT-05): the count replaces the route and the bottom toolbar carries the selection's commands.
    func mockPage(_ page: MockPage, composing: Bool = false, selected: Int? = nil) -> some View {
        inlineTitle(page.title, route: page.route, subtitle: selected.map { "\($0) Selected" })
            .navigationBarBackButtonHidden(selected != nil)
            .toolbar {
                if selected != nil {
                    ToolbarItem(placement: .topBarLeading) { Button("Select All") {} }
                    ToolbarItem(placement: .confirmationAction) { Button("Done") {} }
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button {} label: { Label("Complete", systemImage: "checkmark.square") }
                        Button {} label: { Label("Schedule", systemImage: "calendar") }
                        Button {} label: { Label("Move To", systemImage: "folder") }
                        Spacer()
                        Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
                        Menu { SelectionMenu() } label: { Label("More", systemImage: "ellipsis") }
                    }
                } else {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            if page.section {
                                Section {
                                    Button {} label: { Label("Edit Text", systemImage: "pencil") }
                                    Button {} label: { Label("Add to Section", systemImage: "plus") }
                                    Button {} label: { Label("Zoom Out", systemImage: "arrow.down.right.and.arrow.up.left") }
                                }
                            }
                            ViewOptionsItems()
                        } label: { Label("View Options", systemImage: "ellipsis") }
                    }
                    ToolbarItemGroup(placement: .bottomBar) {
                        Spacer()
                        NewItemButton()
                    }
                }
            }
            .toolbar(composing ? .hidden : .visible, for: .bottomBar)
    }

    /// Presents `sheet` just after launch, for mockups of a screen that opens in a sheet over another.
    func mockSheet<Sheet: View>(detents: Set<PresentationDetent> = [.large], @ViewBuilder _ sheet: @escaping () -> Sheet) -> some View {
        modifier(MockSheet(detents: detents, sheet: sheet))
    }

    /// A container's title with its route as caption, whose menu lists the route (NAV-04); the real one is `inlineTitle(_:caption:menu:)` in `Ori/Chrome.swift`.
    func inlineTitle(_ title: String, route: [String], subtitle: String? = nil) -> some View {
        inlineTitle(title, caption: subtitle ?? (route.isEmpty ? nil : route.joined(separator: " › ")), menuEnabled: !(route.isEmpty && subtitle == nil)) { RouteItems(route: route) }
    }

    @ViewBuilder func routeSubtitle(_ route: [String]) -> some View {
        if #available(iOS 26.0, *), !route.isEmpty {
            navigationSubtitle(route.joined(separator: " › "))
        } else {
            self
        }
    }
}

/// Up: each route level, nearest last, as the web's Location sheet lists them (NAV-04).
struct RouteItems: View {
    let route: [String]

    var body: some View {
        ForEach(route.indices, id: \.self) { level in
            Button {} label: { Label(route[level], systemImage: level == 0 ? "externaldrive" : "folder") }
        }
    }
}

struct MockSheet<Sheet: View>: ViewModifier {
    let detents: Set<PresentationDetent>
    let sheet: () -> Sheet
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $shown) { sheet().presentationDetents(detents) }
            .task {
                try? await Task.sleep(for: .milliseconds(400))
                shown = true
            }
    }
}

/// The nav bar's centre on an opened item: its nearest route levels, and a menu of every level for Up (NAV-04).
struct RouteTitle: View {
    let route: [String]

    var body: some View {
        Menu { RouteItems(route: route) } label: {
            HStack(spacing: 4) {
                Text(route.suffix(2).joined(separator: " › ")).lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2.weight(.bold))
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.secondary)
        }
    }
}

/// The selection toolbar's More (INT-05): the date tiles, status, and the commands that fit several items.
struct SelectionMenu: View {
    var body: some View {
        ControlGroup {
            Button {} label: { Label("Today", systemImage: "sun.max") }
            Button {} label: { Label("Tomorrow", systemImage: "sunrise") }
            Button {} label: { Label("Later", systemImage: "arrow.right") }
        }
        Button {} label: { Label("Schedule…", systemImage: "calendar") }
        Picker(selection: .constant(TodoState.ready)) {
            ForEach(TodoState.settable, id: \.self) { Label($0.label, systemImage: $0.symbol).tag($0) }
        } label: {
            Label("Set Status", systemImage: "square.righthalf.filled")
            Text("Mixed")
        }
        .pickerStyle(.menu)
        Section {
            Button {} label: { Label("Move To…", systemImage: "folder") }
            Button {} label: { Label("Cut", systemImage: "scissors") }
            Button {} label: { Label("Copy Text", systemImage: "doc.on.clipboard") }
            Button {} label: { Label("Copy as Links", systemImage: "link") }
            Button {} label: { Label("Message Agent…", systemImage: "bubble.left.and.text.bubble.right") }
        }
        Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
    }
}

/// The type choices of the New menu (NEW-05, NEW-06), as the mockups draw them; the real `+` builds its own from `DraftKind`.
struct NewItemTypes: View {
    var body: some View {
        Section {
            Button {} label: { Label("Text", systemImage: "text.alignleft") }
            Button {} label: { Label("Heading", systemImage: "number") }
            Button {} label: { Label("Todo", systemImage: "square") }
            Button {} label: { Label("Folder", systemImage: "folder") }
            Button {} label: { Label("Markdown Note", systemImage: "doc.text") }
            Button {} label: { Label("File", systemImage: "doc") }
            Button {} label: { Label("Query", systemImage: "line.3.horizontal.decrease.circle") }
        }
        Section {
            Button {} label: { Label("Link to Item…", systemImage: "link") }
            Button {} label: { Label("Link to Session…", systemImage: "bubble.left.and.text.bubble.right") }
            Button {} label: { Label("Add File…", systemImage: "doc.badge.plus") }
            Button {} label: { Label("New Database…", systemImage: "cylinder.split.1x2") }
        }
    }
}
