import SwiftUI

/// An opened folder, todo or query (VW-01): entries as document rows under group headers (LAY-19), inline expansion, the filtered row, and a failure in place of the list when it could not load (ASY-07).
struct OriPageView: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @StateObject private var selection = OriSelection()
    @StateObject private var lift = RowLift()
    @ObservedObject private var options = OriViewOptions.shared
    @ObservedObject private var composer = OriComposer.shared

    var body: some View {
        let rows = store.listings[path] == nil ? nil : store.rows(path, composing: true)
        let directory = store.listings[path]?.directory
        List(selection: $selection.ids) {
            if let rows {
                ForEach(rows) { row in
                    OriRowView(row: row, page: path)
                        .moveDisabled(row.target == nil)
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
        }
        .toolbar {
            if !selection.active {
                if directory?.isTodo == true {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { presenter.sheet = .details(path: path) } label: { Label("Details", systemImage: "info.circle") }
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
        .refreshable { await store.refresh() }
        .task { await store.open(path) }
        .onAppear { store.show(path); OriRecents.note(path) }
        .onDisappear { store.hide(path) }
        .overlay { unavailable(rows == nil) }
        .overlay { if options.layout.isGrid, rows != nil { OriGridView(path: path).environmentObject(selection) } }
        .searchBar(page: path, plus: true, hidden: selection.active || composer.page == path)
        .banner()
        .environment(\.pagePath, path)
    }

    /// The ancestors Up can go to, outermost first (NAV-04).
    private var stops: [String] {
        let parts = path.split(separator: "/").map(String.init)
        return path.isEmpty ? [] : [""] + parts.indices.dropLast().map { parts[...$0].joined(separator: "/") }
    }

    private func title(_ directory: OriItem?) -> String {
        path.isEmpty ? store.workspaceName : directory?.label ?? (path as NSString).lastPathComponent
    }

    @ViewBuilder private func unavailable(_ empty: Bool) -> some View {
        if empty {
            if let failure = store.failures[path] {
                ContentUnavailableView {
                    Label(failure.refused ? "Query Couldn’t Run" : "Could Not Load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure.message)
                } actions: {
                    Button("Retry") { Task { await store.retry(path) } }.buttonStyle(.borderedProminent)
                }
            } else {
                ProgressView()
            }
        }
    }
}

private struct GroupHeader: View {
    let id: String
    let label: String
    let count: Int
    let collapsed: Bool
    let page: String
    @EnvironmentObject private var store: OriStore

    var body: some View {
        Button {
            if collapsed { store.collapsedGroups[page, default: []].remove(id) } else { store.collapsedGroups[page, default: []].insert(id) }
        } label: {
            HStack(spacing: 6) {
                Text(label).font(.headline).foregroundStyle(.primary)
                Text("\(count)").foregroundStyle(.secondary)
                Spacer()
                Disclosure(open: !collapsed)
            }
            .padding(.top, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

extension View {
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
            ComposerRow(id: row.id)
        } else {
            content
                .padding(.leading, CGFloat(row.depth) * RowLift.indent)
                .rowActions(row)
                .liftRow(row.id, lift)
                .pageRow()
        }
    }

    @ViewBuilder private var content: some View {
        switch row.kind {
        case .heading(let item, let level, let folded, let key):
            Button { store.toggleFolded(key) } label: {
                HStack {
                    Text(item.headingText).font(level <= 1 ? .title2.bold() : .title3.bold())
                    Spacer()
                    Disclosure(open: !folded)
                }
                .padding(.top, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
        case .text(let item, _):
            InlineTextRow(item: item)
        case .item(let item):
            ItemRowView(row: item)
        case .filtered(let count, let revealed, let collection):
            Button {
                if revealed { store.revealed.remove(collection) } else { store.revealed.insert(collection) }
            } label: {
                FilteredRow(count: count, revealed: revealed)
            }
            .buttonStyle(.plain)
        case .group(let label, let count, let collapsed, let page):
            GroupHeader(id: row.id, label: label, count: count, collapsed: collapsed, page: page)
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
        case .preview(let line):
            Text(line.isEmpty ? " " : line).font(.system(.footnote, design: .monospaced)).foregroundStyle(.secondary).lineLimit(1).padding(.leading, 40)
        case .showMore(let count):
            Button { store.revealedFileRows.insert(String(row.id.dropFirst("show-more:".count))) } label: {
                Text("Show \(count) More Lines").font(.subheadline).foregroundStyle(.tint).padding(.leading, 40)
            }
            .buttonStyle(.plain)
        case .commentsHeading(let path, let count, let collapsed):
            Button { store.toggleExpanded(CommentsSection.key(path)) } label: {
                HStack(spacing: 12) {
                    Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 28)
                    Text("Comments").fontWeight(.semibold)
                    Text("\(count)").foregroundStyle(.secondary)
                    Spacer()
                    Disclosure(open: !collapsed)
                }
                .padding(.top, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("comments-header")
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

private struct ItemRowView: View {
    let row: ItemRow
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        let item = row.item
        HStack(spacing: 12) {
            glyph.frame(width: 28)
            Button { nav.open(item) } label: {
                HStack(spacing: 8) {
                    Text(item.label)
                        .lineLimit(2)
                        .foregroundStyle(dimmed ? .secondary : .primary)
                    ForEach(row.chips.filter { PhoneChip.kinds.contains($0.kind) }, id: \.self) { PhoneChip(chip: $0) }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.label)
            if row.expandable {
                Button { store.toggleExpanded(row.key) } label: { Disclosure(open: row.expanded).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(row.expanded ? "Collapse \(item.label)" : "Expand \(item.label)")
            }
        }
    }

    private var dimmed: Bool { row.todo?.deferred ?? false }

    @ViewBuilder private var glyph: some View {
        let item = row.item
        if item.isTodo {
            GlyphControl(item: item, todo: row.todo)
        } else if let emoji = item.emoji {
            Text(emoji)
        } else if item.type == "decision" {
            DecisionGlyph(status: item.decisionStatus)
        } else {
            switch item.kind {
            case .folder: Image(systemName: "folder.fill").foregroundStyle(.tint)
            case .markdown: Image(systemName: "doc.text").foregroundStyle(.secondary)
            case .link: Image(systemName: "arrow.up.right.square").foregroundStyle(.tint)
            case .database: Image(systemName: "cylinder.split.1x2").foregroundStyle(.tint)
            default: Image(systemName: "doc").foregroundStyle(.secondary)
            }
        }
    }
}

/// The chips a phone row shows (PRE-04): an agent's unread reply (AGT-02) and an overdue schedule.
private struct PhoneChip: View {
    static let kinds: Set<String> = ["reply", "overdue"]
    let chip: RowChip

    private var tint: Color { chip.kind == "overdue" ? .red : .orange }

    var body: some View {
        Group {
            if chip.kind == "reply" { Label(chip.text, systemImage: "arrowshape.turn.up.left.fill").labelStyle(.titleAndIcon) } else { Text(chip.text) }
        }
        .font(.caption.weight(.medium))
        .lineLimit(1)
        .foregroundStyle(tint)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(tint.opacity(0.15), in: Capsule())
        .accessibilityLabel(chip.title.map { "\(chip.text): \($0)" } ?? chip.text)
        .accessibilityIdentifier("chip-\(chip.kind)")
    }
}

/// A todo's glyph: a tap completes or reopens it, press and hold opens the status chooser (TDO-03, TDO-04, PA-05).
struct GlyphControl: View {
    let item: OriItem
    var todo: TodoRowState?
    @EnvironmentObject private var store: OriStore

    var body: some View {
        let todo = todo ?? item.todoRow
        let state = store.state(of: item, todo: todo)
        let agent = store.predicted[item.path] == nil ? todo?.agentState : nil
        Menu {
            Picker("Status", selection: Binding(
                get: { TodoState.settable.contains(state) ? state : .ready },
                set: { status in Task { await store.choose(status, for: item) } }
            )) {
                ForEach(TodoState.settable, id: \.self) { option in
                    Label(option.label, systemImage: option.symbol).tag(option)
                }
            }
            .pickerStyle(.inline)
        } label: {
            TodoGlyph(state: state, agent: agent)
                .foregroundStyle(agent == nil && store.predicted[item.path] == nil && todo?.deferred == true ? .secondary : .primary)
                .opacity(store.pending.contains(item.path) ? 0.5 : 1)
                .frame(width: 28, height: 32)
                .contentShape(Rectangle())
        } primaryAction: {
            Task { await store.toggle(item) }
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .disabled(store.pending.contains(item.path))
        .accessibilityLabel(agent == nil ? state.label : todo?.agentLabel ?? state.label)
        .accessibilityValue(state.isFinished ? "Checked" : "Unchecked")
        .accessibilityIdentifier("glyph-\(item.label)")
    }
}

extension View {
    /// A dismissible notice at the bottom of a screen for a failure that did not stop the page (ASY-02).
    func banner() -> some View { modifier(BannerModifier()) }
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
