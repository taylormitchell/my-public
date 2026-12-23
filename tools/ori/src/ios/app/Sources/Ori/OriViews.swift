import SwiftUI

/// An opened folder, todo or query: entries as document rows under group headers (LAY-19), inline expansion, the filtered row, and a failure in place of the list when it could not load.
struct OriPageView: View {
    let path: String
    /// Where the page was reached through a symlink or query (NAV-03), which its caption and Up follow; the page's own path when it was opened at its location.
    var via: String? = nil
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @StateObject private var selection = OriSelection()
    @StateObject private var lift = RowLift()
    @ObservedObject private var options = OriViewOptions.shared
    @ObservedObject private var composer = OriComposer.shared

    var body: some View {
        let rows = store.listings[path] == nil ? nil : store.rows(path, logged: true)
        let directory = store.listings[path]?.directory
        let seen = seen(rows)
        List(selection: selection.binding(rows ?? [])) {
            if let rows {
                ForEach(rows, id: \.drawn) { row in
                    OriRowView(row: row, page: path)
                        .moveDisabled(row.target == nil)
                        .tag(row.id)
                }
                .onMove(perform: selection.active ? { RowHandles.move($0, to: $1, in: rows, runner: CommandRunner(store: store, nav: nav, presenter: presenter), selection: selection) } : nil)
                ForEach((store.listings[path]?.notices).flatMap { $0.isEmpty ? nil : $0 } ?? store.queries[path]?.notices ?? [], id: \.self) { notice in
                    Text(notice).font(.footnote).foregroundStyle(.secondary).pageRow()
                }
                if store.listings[path]?.truncated == true {
                    Text("Only part of this folder is shown").font(.footnote).foregroundStyle(.secondary).pageRow()
                }
            }
            CommentsSection(path: path)
        }
        .rowLift(lift, runner: CommandRunner(store: store, nav: nav, presenter: presenter))
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 36)
        .inlineTitle(title(directory), caption: selection.active ? "\(selection.ids.count) Selected" : stops.isEmpty ? nil : stops.map { store.label(of: $0) }.joined(separator: " › "), menuEnabled: !stops.isEmpty && !selection.active) {
            PageCommandItems(path: path)
            Section {
                ForEach(stops, id: \.self) { stop in
                    Button { nav.openPage(stop) } label: { Label(store.label(of: stop), systemImage: stop.isEmpty ? "externaldrive" : "folder") }
                }
            }
            if via != nil { LocationLink(path: path) { nav.openPage(path) } }
        }
        .toolbar {
            if !selection.active {
                if directory?.isTodo == true {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { presenter.sheet = .details(path: path, via: via) } label: { Label("Details", systemImage: "info.circle") }
                            .accessibilityIdentifier("details-button")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { ViewOptionsItems(select: { selection.begin() }) } label: { Label("View Options", systemImage: "ellipsis") }
                }
            }
        }
        .linkChooser()
        .composerBar(page: path)
        .textEditAlert()
        .selectionChrome(selection, page: path)
        .environmentObject(selection)
        .syncRefreshable { await store.refresh() }
        .task { await store.open(path) }
        .onAppear { store.show(path); OriRecents.note(path) }
        .onDisappear { store.hide(path) }
        .traced(path, seen)
        .overlay { unavailable(rows) }
        .overlay {
            if rows != nil, options.layout == .kanban { OriKanbanView(path: path).environmentObject(selection) }
            else if options.layout.isGrid, rows != nil { OriGridView(path: path).environmentObject(selection) }
        }
        .searchBar(page: path, plus: true, hidden: selection.active || composer.page == path)
        .banner()
        .environment(\.pagePath, path)
    }

    /// What the page shows, for `Trace`. Rows that are none, though the folder is unread or has entries, are a blank page.
    private func seen(_ rows: [OriRow]?) -> PageSeen {
        if rows?.isEmpty ?? true, let problem = (rows == nil ? store.failures[path]?.message : nil) ?? (store.faults["stalled:\(path)"] == nil ? store.fault(of: path) : nil) { return .error(problem) }
        guard let rows, !rows.isEmpty || store.listings[path]?.entries.isEmpty == true else { return .blank }
        return .rows(rows.map(\.id))
    }

    /// The ancestors Up can go to, outermost first (NAV-04).
    private var stops: [String] {
        let route = via ?? path
        let parts = route.split(separator: "/").map(String.init)
        return route.isEmpty ? [] : [""] + parts.indices.dropLast().map { parts[...$0].joined(separator: "/") }
    }

    private func title(_ directory: OriItem?) -> String {
        path.isEmpty ? store.workspaceName : directory?.label ?? (path as NSString).lastPathComponent
    }

    @ViewBuilder private func unavailable(_ rows: [OriRow]?) -> some View {
        if rows?.isEmpty ?? true {
            if let failure = store.failures[path], rows == nil {
                ContentUnavailableView {
                    Label(failure.refused ? "Query Couldn’t Run" : "Could Not Load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure.message)
                } actions: {
                    Button("Retry") { Task { await store.retry(path) } }.buttonStyle(.borderedProminent)
                }
            } else if let fault = store.fault(of: path) {
                ContentUnavailableView {
                    Label(store.faults["stalled:\(path)"] == fault ? "Still Loading" : "Could Not Load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(fault)
                } actions: {
                    Button("Retry") { Task { await store.retry(path) } }.buttonStyle(.borderedProminent)
                }
            } else if rows == nil {
                ProgressView()
            }
        }
    }
}

struct GroupHeader: View {
    let node: ScreenNode
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            HStack(spacing: 6) {
                Text(node.label ?? "").font(.headline).foregroundStyle(.primary)
                Text("\(node.count ?? 0)").foregroundStyle(.secondary)
                Spacer()
                Disclosure(open: !node.collapsed)
            }
            .padding(.top, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

extension View {
    /// Records what a page has on screen, from when it opens to when it is left.
    func traced(_ path: String, _ seen: PageSeen) -> some View {
        onAppear { Trace.shared.page(path, seen) }
            .onChange(of: seen) { _, now in Trace.shared.page(path, now) }
            .onDisappear { Trace.shared.left(path) }
    }

    func pageRow() -> some View {
        listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 16))
    }
}

struct OriRowView: View {
    let row: OriRow
    let page: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @Environment(\.rowLift) private var lift

    var body: some View {
        if case .draft = row.kind {
            if let node = row.node { DraftRowView(row: row, node: node).padding(.leading, CGFloat(row.depth) * RowLift.indent).pageRow() }
        } else {
            content
                .padding(.leading, CGFloat(row.depth) * RowLift.indent)
                .rowActions(row)
                .liftRow(row.id, lift)
                .pageRow()
        }
    }

    private func press(_ action: ScreenNode.Action?) { RowPress(store: store, nav: nav).run(action, page: row.page.path) }

    private func headingRow(_ item: OriItem, _ node: ScreenNode, folded: Bool, key: DisclosureKey) -> some View {
        let title = Text(node.label(or: item.headingText)).font((node.arrangement.label?.level ?? 1) <= 1 ? .title2.bold() : .title3.bold())
        return Group {
            if let fold = node.part(.fold) {
                Button { RowPress(store: store, nav: nav).run(fold.action, item: item, key: key) } label: {
                    HStack { title; Spacer(); Disclosure(open: !folded) }.padding(.top, 10).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                HStack { title; Spacer() }.padding(.top, 10)
            }
        }
        .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var content: some View {
        switch row.kind {
        case .heading(let item, _, let folded, let key):
            if let node = row.node { headingRow(item, node, folded: folded, key: key) }
        case .text(let item, let key):
            if let node = row.node { InlineTextRow(item: item, node: node, key: key, depth: row.depth, rowTarget: row.target) }
        case .item(let item):
            if let node = row.node { ItemRowView(row: item, node: node, target: row.target) }
        case .filtered:
            if let node = row.node {
                Button { press(node.action) } label: { FilteredRow(count: node.count ?? 0, revealed: node.revealed) }
                    .buttonStyle(.plain)
            }
        case .group:
            if let node = row.node { GroupHeader(node: node, press: { press(node.action) }) }
        case .loading(let path):
            ProgressView().frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 40).task { await store.loadExpansion(path, page: page) }
        case .failure(let path, let message):
            HStack {
                Text(message).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                Spacer()
                Button("Retry") { Task { await store.loadExpansion(path) } }.font(.subheadline)
            }
            .padding(.leading, 40)
        case .note(let text):
            Text(text).font(.subheadline).foregroundStyle(.secondary).padding(.leading, 40)
        case .preview:
            Text(row.node?.line.flatMap { $0.isEmpty ? nil : $0 } ?? " ").font(.system(.footnote, design: .monospaced)).foregroundStyle(.secondary).lineLimit(1).padding(.leading, 40)
        case .decisionPreview(let path):
            Button { Task { if let item = try? await store.api.get(path) { nav.open(item) } } } label: { DecisionPreview(path: path) }.buttonStyle(.plain)
        case .showMore(let count):
            Button { store.revealedFileRows.insert(String(row.id.dropFirst("show-more:".count))) } label: {
                Text("Show \(count) More Lines").font(.subheadline).foregroundStyle(.tint).padding(.leading, 40)
            }
            .buttonStyle(.plain)
        case .commentsHeading:
            if let node = row.node {
                Button { press(node.action) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 28)
                        Text("Comments").fontWeight(.semibold)
                        Text("\(node.count ?? 0)").foregroundStyle(.secondary)
                        Spacer()
                        Disclosure(open: !node.collapsed)
                    }
                    .padding(.top, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("comments-header")
            }
        case .commentAdd(let path):
            Button { presenter.sheet = .addComment(path: path) } label: {
                HStack(spacing: 12) {
                    Image(systemName: "plus").frame(width: 28)
                    Text("Add a Comment")
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("add-comment")
        case .comment(let comment):
            CommentEntryRow(comment: comment)
        case .commentsOlder(let path, let count):
            Button { store.allComments.insert(path) } label: {
                HStack {
                    Text("Show \(count) Older").font(.subheadline).foregroundStyle(.tint).padding(.leading, 40)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("show-older")
        case .draft:
            EmptyView()
        }
    }
}

/// What a press on a part of a row's node runs, onto iOS's handlers; touch has no gutter, so the actions of its parts are not pressed here.
@MainActor struct RowPress {
    let store: OriStore
    let nav: OriNav

    func run(_ action: ScreenNode.Action?, item: OriItem? = nil, key: DisclosureKey? = nil, page: String = "", edit: () -> Void = {}) {
        if let action { Trace.shared.note("do", "\(action.name)\(item.map { " \($0.path)" } ?? "")") }
        switch action {
        case .completeTodo: if let item { Task { await store.toggle(item) } }
        case .openItem, .openChip: if let item { nav.open(item, query: key?.query) }
        case .expand: if let key { store.toggleExpanded(key) }
        case .foldSection: if let key { store.toggleFolded(key) }
        case .editText, .rename: edit()
        case .collapseGroup(let id):
            if store.collapsedGroups[page, default: []].contains(id) { store.collapsedGroups[page, default: []].remove(id) } else { store.collapsedGroups[page, default: []].insert(id) }
        case .revealFiltered(let collection):
            if store.revealed.contains(collection) { store.revealed.remove(collection) } else { store.revealed.insert(collection) }
        case .toggleComments(let path): store.toggleExpanded(CommentsSection.key(path))
        case .openLocation(let path): nav.openPage(path)
        case .retryCreate(let id): OriComposer.shared.retry(id)
        case .toggleMetadata, .insertBelow, .addFieldBeside, .addInside, .addComment, .showMoreLines, .rowMenu, .fieldMenu, .statusMenu, .editField, nil: break
        }
    }
}

private struct ItemRowView: View {
    let row: ItemRow
    let node: ScreenNode
    let target: CommandTarget?
    @Environment(\.pagePath) private var page
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @ObservedObject private var typing = OriTyping.shared
    @State private var text: String?
    @State private var caret: String.Index?
    @State private var selection: TextSelection?
    @State private var width: CGFloat = 0
    @FocusState private var focused: Bool

    private var press: RowPress { RowPress(store: store, nav: nav) }

    /// A tap on the words edits them in place, as in Reminders (PA-65): the full text wraps, and the glyph sits on its first line (`onFirstLine`).
    var body: some View {
        let item = row.item
        let line = node.arrangement
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            ForEach(Array(line.leading.enumerated()), id: \.offset) { part($1).frame(width: 28).aliasMarked(node.variants["alias"], lift: $1.variants["type"] == "todo" ? 4 : -3).onFirstLine() }
            if let label = line.label {
                words(label)
                // PRE-04: the chips sit in a column at the row's end, and the title wraps before them.
                ForEach(Array(line.trailing.enumerated()), id: \.offset) { if let chip = $1.chip { PhoneChip(chip: chip, identifier: $1.identifier(label: item.label)).fixedSize() } }
            }
            ForEach(Array(line.trailing.enumerated()), id: \.offset) { part($1).onFirstLine() }
        }
    }

    @ViewBuilder private func words(_ label: ScreenNode) -> some View {
        let item = row.item
        let shown = node.label(or: item.label)
        if text != nil, let target {
            TextField("", text: Binding(get: { text ?? "" }, set: { text = $0 }), selection: $selection, axis: .vertical)
                .focused($focused)
                .onAppear { focused = true }
                .accessibilityIdentifier("title-editor")
                .onChange(of: text) { _, new in
                    if new?.hasSuffix("\n") == true { commit(target, returned: true) }
                }
                .onChange(of: focused) { _, now in
                    guard text != nil else { return }
                    guard now else { if typing.choosing == nil { commit(target) }; return }
                    typing.editing = page
                    Task { selection = TextSelection(insertionPoint: caret.flatMap { $0 <= (text ?? "").endIndex ? $0 : nil } ?? (text ?? "").endIndex) }
                }
                .onChange(of: typing.linkRequests) { _, _ in
                    guard focused, target.renamesTitle else { return }
                    typing.choose(.item) { pick in
                        if case .item(let linked) = pick { var edited = text ?? ""; edited.insertAtCaret("[[\(linked.path)]]", &selection); text = edited }
                        focused = true
                    }
                }
        } else {
            Text(shown)
                .foregroundStyle(dimmed ? .secondary : .primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .contentShape(Rectangle())
                .gesture(SpatialTapGesture().onEnded { tap in
                    press.run(label.action, item: item, key: row.key, edit: { if let target { begin(target, shownText: shown, at: tap.location) } })
                })
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(item.label)
                .accessibilityHint(opens(label.action) ? "Opens it" : "Edits the words")
        }
    }

    private func opens(_ action: ScreenNode.Action?) -> Bool {
        if case .openItem? = action { return true }
        return false
    }

    private func begin(_ target: CommandTarget, shownText: String, at point: CGPoint) {
        let edited = target.renameText
        text = edited
        caret = edited == shownText ? TextHit.caret(edited, at: point, width: width) : nil
        if target.renamesTitle { OriComposer.shared.edit(page: target.page.path, key: target.id, path: target.item.path, text: edited, textItem: false, store: store) }
    }

    /// Return on a title also starts a sibling below it, as Reminders does: the draft `ori-view`'s Insert below gives (ORI-229 keeps it if left empty).
    private func commit(_ target: CommandTarget, returned: Bool = false) {
        guard let edited = text?.trimmingCharacters(in: .newlines) else { return }
        text = nil
        if typing.editing == page { typing.editing = nil }
        RowRename.commit(target, text: edited, store: store) { failed in
            begin(target, shownText: "", at: .zero)
            text = failed
        }
        if returned, target.renamesTitle, edited.trimmed != nil {
            CommandRunner(store: store, nav: nav, presenter: presenter).insert("item.insert-below", [target]) {}
        }
    }

    private var dimmed: Bool { row.todo?.deferred ?? false }

    @ViewBuilder private func part(_ part: ScreenNode) -> some View {
        switch part.component {
        case .glyph: glyph(part)
        case .disclosure:
            Button { press.run(part.action, item: row.item, key: row.key) } label: { Disclosure(open: row.expanded).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityLabel(row.expanded ? "Collapse \(row.item.label)" : "Expand \(row.item.label)")
        default: EmptyView()
        }
    }

    @ViewBuilder private func glyph(_ part: ScreenNode) -> some View {
        let item = row.item
        if part.variants["type"] == "todo" {
            GlyphControl(item: item, glyph: part, todo: row.todo, identifier: part.identifier(label: item.label)) { press.run(part.action, item: item, key: row.key) }
        } else if part.action != nil {
            Button { press.run(part.action, item: item, key: row.key) } label: { icon(item, part).frame(height: 32).contentShape(Rectangle()) }.buttonStyle(.plain)
        } else {
            icon(item, part)
        }
    }

    @ViewBuilder private func icon(_ item: OriItem, _ part: ScreenNode) -> some View {
        if let emoji = item.emoji {
            Text(emoji)
        } else if part.variants["type"] == "decision" {
            DecisionGlyph(status: OriDecision.Status(rawValue: part.variants["state"] ?? "") ?? .open)
        } else {
            (item.kind == .todo ? .file : item.kind).icon
        }
    }
}

/// A chip a phone row draws (PRE-04): an unread update such as an agent's reply (AGT-02), a dot unless the display settings say otherwise, and an overdue schedule, as the tree lists them.
private struct PhoneChip: View {
    let chip: ScreenNode.Chip
    let identifier: String?

    private var tint: Color { chip.kind == "overdue" ? .red : .orange }
    private var dot: Bool { chip.kind == "reply" && chip.text.isEmpty }

    var body: some View {
        Group {
            if dot { Circle().frame(width: 7, height: 7) }
            else if chip.kind == "reply" { Label(chip.text, systemImage: "arrowshape.turn.up.left.fill").labelStyle(.titleAndIcon) } else { Text(chip.text) }
        }
        .font(.caption.weight(.medium))
        .lineLimit(1)
        .foregroundStyle(tint)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(tint.opacity(dot ? 0 : 0.15), in: Capsule())
        .accessibilityLabel(dot ? chip.title ?? "Unread" : chip.title.map { "\(chip.text): \($0)" } ?? chip.text)
        .accessibilityIdentifier(identifier ?? "")
    }
}

/// A todo's glyph: a tap completes or reopens it, press and hold opens the status chooser (TDO-03, PA-05). What it draws is the screen tree's glyph node (TDO-02): its state, or the agent's in place of it, its mark and its tooltip; only a status the user just chose and the service has not confirmed (`predicted`) draws in its place.
struct GlyphControl: View {
    let item: OriItem
    let glyph: ScreenNode
    var todo: TodoRowState?
    let identifier: String?
    let press: () -> Void
    @EnvironmentObject private var store: OriStore

    var body: some View {
        let todo = todo ?? item.todoRow
        let drawn = glyph.todoGlyph
        let predicted = store.predicted[item.path]
        let agent = predicted == nil ? drawn?.agent : nil
        let state = predicted ?? drawn?.state ?? .ready
        let status = predicted ?? todo?.state ?? .ready
        Menu {
            Picker("Status", selection: Binding(
                get: { TodoState.settable.contains(status) ? status : .ready },
                set: { status in Task { await store.choose(status, for: item) } }
            )) {
                ForEach(TodoState.settable, id: \.self) { option in
                    Label(option.label, systemImage: option.symbol).tag(option)
                }
            }
            .pickerStyle(.inline)
        } label: {
            TodoGlyph(state: state, agent: agent, mark: drawn?.mark)
                .foregroundStyle(agent == nil && store.predicted[item.path] == nil && todo?.deferred == true ? .secondary : .primary)
                .opacity(store.pending.contains(item.path) ? 0.5 : 1)
                .frame(width: 28, height: 32)
                .contentShape(Rectangle())
        } primaryAction: { press() }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .disabled(store.pending.contains(item.path))
        .accessibilityLabel(agent == nil ? state.label : glyph.text ?? state.label)
        .accessibilityValue(status.isFinished ? "Checked" : "Unchecked")
        .accessibilityIdentifier(identifier ?? "")
    }
}

extension View {
    /// A dismissible notice at the bottom of a screen for a failure that did not stop the page (ASY-02).
    func banner() -> some View { modifier(BannerModifier()) }
}

extension View {
    /// Pull to refresh on every Ori page (WSP-12): a pull sync, then `reload`, with the spinner held and "Syncing…" shown until the sync ends, and a failure as a banner.
    func syncRefreshable(reload: @escaping () async -> Void) -> some View { modifier(SyncRefreshModifier(reload: reload)) }
}

private struct SyncRefreshModifier: ViewModifier {
    @EnvironmentObject private var workspace: Workspace
    @EnvironmentObject private var store: OriStore
    @State private var syncing = false
    let reload: () async -> Void

    func body(content: Content) -> some View {
        content
            // PA-60: iOS runs a sync when a page is pulled down, since it holds its own copy; the web reads a service's checkout, which Tide keeps current, so its refresh only reloads (ORI-211). Reason: only a client with its own copy has anything to pull.
            .refreshable {
                syncing = true
                await workspace.sync("pull")
                await reload()
                syncing = false
                if let failure = workspace.status.failure { store.banner = "Couldn't sync: \(failure)" }
            }
            .overlay(alignment: .top) {
                if syncing {
                    HStack(spacing: 6) {
                        ProgressView().controlSize(.small)
                        Text("Syncing…").font(.footnote)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(.bar, in: Capsule())
                    .padding(.top, 8)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("pull-syncing")
                }
            }
    }
}

private struct BannerModifier: ViewModifier {
    @EnvironmentObject private var store: OriStore

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom) {
            if let banner = store.banner {
                HStack {
                    Text(banner).font(.footnote).lineLimit(3)
                    Spacer()
                    Button("Dismiss") { store.banner = nil }.font(.footnote)
                }
                .padding(10)
                .background(.bar)
            }
        }
    }
}
