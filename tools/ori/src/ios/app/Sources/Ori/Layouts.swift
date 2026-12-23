import OriEngine
import SwiftUI

/// How a container's entries are arranged on this device (LAY-01); like the web client's, it is never stored in the workspace.
enum PageLayout: String, CaseIterable, Identifiable {
    case document, list, cards, icons, kanban

    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var isGrid: Bool { self == .cards || self == .icons }
    var isFlat: Bool { self != .document }
}

/// What sorts a page's entries into groups: its top-level headings, or whatever else a layout makes of them (LAY-19).
enum PageGrouping: String, CaseIterable, Identifiable {
    case none, heading, attention, agent, status, type, parent

    var id: String { rawValue }
    var label: String { rawValue.capitalized }
}

/// The device's layout and each page's grouping, kept in UserDefaults as the web keeps them in localStorage.
@MainActor
final class OriViewOptions: ObservableObject {
    static let shared = OriViewOptions()

    @Published var layout: PageLayout {
        didSet { UserDefaults.standard.set(layout.rawValue, forKey: "ori:layout") }
    }
    @Published private(set) var groupings: [String: PageGrouping]

    private init() {
        layout = PageLayout(rawValue: UserDefaults.standard.string(forKey: "ori:layout") ?? "") ?? .document
        let stored = UserDefaults.standard.dictionary(forKey: "ori:groupings") as? [String: String] ?? [:]
        groupings = stored.compactMapValues(PageGrouping.init(rawValue:))
    }

    /// The grouping a page shows and its label, as `ori-view` decides them: this device's choice over the folder's saved group.
    func grouping(for page: String, saved directory: OriItem?) -> (choice: PageGrouping, label: String) {
        guard let directory, let body = try? JSONEncoder().encode(directory) else { return (.none, PageGrouping.none.label) }
        let item = String(decoding: body, as: UTF8.self), chosen = groupings[page]?.rawValue
        func decoded(_ text: String?) -> String? { text.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8), options: .fragmentsAllowed) as? String } }
        let layout = self.layout.rawValue
        let choice = decoded(try? viewPageGroup(layout: layout, zoomActive: false, chosen: chosen, item: item)).flatMap(PageGrouping.init(rawValue:)) ?? .none
        return (choice, decoded(try? viewGroupingLabel(layout: layout, zoomActive: false, chosen: chosen, item: item)) ?? choice.label)
    }

    func setGrouping(_ grouping: PageGrouping?, for page: String) {
        groupings[page] = grouping
        UserDefaults.standard.set(groupings.mapValues(\.rawValue), forKey: "ori:groupings")
    }
}

private struct PagePathKey: EnvironmentKey { static let defaultValue = "" }

extension EnvironmentValues {
    /// The container the toolbar's menus act on.
    var pagePath: String {
        get { self[PagePathKey.self] }
        set { self[PagePathKey.self] = newValue }
    }
}

// MARK: View options

/// The page's `···`: Undo and Redo, then the view options (VW-02).
struct ViewOptionsItems: View {
    /// Starts selecting on the page; nil where there is none.
    var select: (() -> Void)?
    /// Draws the `···` button too, as a `SteadyMenu`: the items are too tall for the menu to show at once, so it scrolls.
    var asButton = false
    @Environment(\.pagePath) private var page
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var history: OriHistory
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @ObservedObject private var options = OriViewOptions.shared

    /// Everything the items draw.
    private struct Drawn: Equatable {
        let page: String
        let undo: String?
        let redo: String?
        let layout: PageLayout
        let grouping: PageGrouping
        let groupingLabel: String
        let hasFilter: Bool
        let hidden: Bool
        let hasQuery: Bool
    }

    private var drawn: Drawn {
        let directory = store.listings[page]?.directory
        let grouping = options.grouping(for: page, saved: directory)
        return Drawn(page: page, undo: history.undoSteps.last?.label, redo: history.redoSteps.last?.label, layout: options.layout, grouping: grouping.choice, groupingLabel: grouping.label,
                     hasFilter: store.listings[page]?.filteredPaths.isEmpty == false, hidden: store.showHidden, hasQuery: directory?.hasQuery == true)
    }

    var body: some View {
        if asButton {
            SteadyMenu(value: drawn) { drawn in
                Menu { items(drawn) } label: { Label("View Options", systemImage: "ellipsis") }
            }
        } else {
            items(drawn)
        }
    }

    @ViewBuilder private func items(_ drawn: Drawn) -> some View {
        HistoryButtons(history: history, undo: drawn.undo, redo: drawn.redo)
        Button { select?() } label: { Label("Select", systemImage: "checkmark.circle") }
        Section {
            Picker(selection: Binding(get: { drawn.layout }, set: { options.layout = $0 })) {
                ForEach(PageLayout.allCases) { Text($0.label).tag($0) }
            } label: {
                Label("View As", systemImage: "rectangle.grid.1x2")
                Text(drawn.layout.label)
            }
            .pickerStyle(.menu)
            Picker(selection: Binding(get: { drawn.grouping }, set: { options.setGrouping($0, for: drawn.page) })) {
                ForEach(PageGrouping.allCases) { Text($0.label).tag($0) }
            } label: {
                Label("Group By", systemImage: "square.stack.3d.up")
                Text(drawn.groupingLabel)
            }
            .pickerStyle(.menu)
            item("view.filter", "Filter…", "line.3.horizontal.decrease.circle")
            if drawn.hasFilter { item("view.filter-clear", "Clear Filter", "xmark.circle") }
            item("view.hidden-toggle", drawn.hidden ? "Hide Hidden Items" : "Show Hidden Items", drawn.hidden ? "eye.slash" : "eye")
            Menu {
                item("view.expand-all", "Expand All", "chevron.down.2")
                item("view.expand-layer", "Expand Next Layer", "chevron.down")
                item("view.collapse-layer", "Collapse Deepest Layer", "chevron.up")
                item("view.collapse-all", "Collapse All", "chevron.up.2")
                Menu {
                    ForEach(Array(PageViewActions.layers.enumerated()), id: \.offset) { index, id in item(id, index == 0 ? "1 Layer" : "\(index + 1) Layers", "\(index + 1).circle") }
                } label: { Label("Show Layers", systemImage: "list.bullet.indent") }
            } label: { Label("Expand and Collapse", systemImage: "chevron.up.chevron.down") }
        }
        Section {
            if !drawn.hasQuery { item("view.filter-save", "Save View as Query…", "magnifyingglass") }
            Menu {
                if !drawn.page.isEmpty { item("nav.parent", "Up", "arrow.up") }
                if !drawn.page.isEmpty { item("nav.reveal", "Reveal in Folder", "folder") }
                item("trash.open", "Trash", "trash")
                item("settings.workspace", "Workspace Settings", "gearshape")
                item("help.open", "Help", "questionmark.circle")
            } label: { Label("Go To", systemImage: "arrow.turn.down.right") }
        }
    }

    private func item(_ id: String, _ label: String, _ symbol: String) -> some View {
        Button { run(id) } label: { Label(label, systemImage: symbol) }
    }

    private func run(_ id: String) { PageViewActions(page: page, store: store, nav: nav, presenter: presenter).run(id) }
}

/// The opened page's own commands that act on the view rather than its item, by catalogue id (`commands.ts`), for the page `···` menu and the palette.
@MainActor
struct PageViewActions {
    static let layers = ["view.expand-to-layers.1", "view.expand-to-layers.2", "view.expand-to-layers.3", "view.expand-to-layers.4", "view.expand-to-layers.5", "view.expand-to-layers.6", "view.expand-to-layers.7", "view.expand-to-layers.8", "view.expand-to-layers.9"]

    /// What the palette lists, with each command's name and symbol.
    static let listed: [(id: String, label: String, symbol: String)] = [
        ("view.filter", "Filter…", "line.3.horizontal.decrease.circle"), ("view.filter-clear", "Clear Filter", "xmark.circle"), ("view.filter-save", "Save View as Query…", "magnifyingglass"),
        ("view.hidden-toggle", "Show or Hide Hidden Items", "eye"), ("view.expand-all", "Expand All", "chevron.down.2"), ("view.expand-layer", "Expand Next Layer", "chevron.down"),
        ("view.collapse-layer", "Collapse Deepest Layer", "chevron.up"), ("view.collapse-all", "Collapse All", "chevron.up.2"), ("nav.parent", "Up", "arrow.up"), ("nav.reveal", "Reveal in Folder", "folder"),
        ("item.create-text", "New Text", "text.alignleft"), ("item.create-heading", "New Heading", "number"), ("item.create-todo", "New Todo", "checkmark.square"),
        ("item.create-folder", "New Folder", "folder.badge.plus"), ("item.create-note", "New Note", "doc.text"), ("item.create-file", "New File", "doc"), ("directory.item-picker", "Link to Item…", "link"), ("directory.link-from", "Link from…", "link.badge.plus"),
    ] + layers.enumerated().map { ($0.element, "Show \($0.offset + 1) Layer\($0.offset == 0 ? "" : "s")", "\($0.offset + 1).circle") }

    let page: String
    let store: OriStore
    let nav: OriNav
    let presenter: OriPresenter

    func run(_ id: String) {
        Trace.shared.note("do", "\(id) \(Trace.name(page))")
        switch id {
        case "view.filter": presenter.sheet = .filter(path: page)
        case "view.filter-clear": Task { try? await store.api.updateFilter(""); await store.refresh() }
        case "view.filter-save": presenter.sheet = .newQuery(parent: page)
        case "view.hidden-toggle": store.showHidden.toggle()
        case "view.expand-all": Task { await store.expandLayers(in: page, 8) }
        case "view.expand-layer": Task { await store.expandLayers(in: page, 1) }
        case "view.collapse-layer": store.collapseDeepest(in: page)
        case "view.collapse-all": store.collapseAll(in: page)
        case "nav.parent": nav.leave()
        case "nav.reveal": nav.openPage((page as NSString).deletingLastPathComponent)
        case "trash.open": nav.path.append(OriRoute.trash)
        case "settings.workspace": presenter.sheet = .settings
        case "help.open": presenter.sheet = .help
        case "item.create-text": OriComposer.shared.start(.text, in: DraftPlacement(page: page), store: store)
        case "item.create-heading": OriComposer.shared.start(.heading, in: DraftPlacement(page: page), store: store)
        case "item.create-todo": OriComposer.shared.start(.todo, in: DraftPlacement(page: page), store: store)
        case "item.create-folder": OriComposer.shared.start(.folder, in: DraftPlacement(page: page), store: store)
        case "item.create-note": OriComposer.shared.start(.markdown, in: DraftPlacement(page: page), store: store)
        case "item.create-file": OriComposer.shared.start(.file, in: DraftPlacement(page: page), store: store)
        case "directory.item-picker", "directory.link-from":
            OriComposer.shared.start(.text, in: DraftPlacement(page: page), store: store)
            OriComposer.shared.link(id == "directory.link-from" ? .linked : .item)
        default:
            if let index = Self.layers.firstIndex(of: id) {
                store.collapseAll(in: page)
                Task { await store.expandLayers(in: page, index) }
            }
        }
    }
}

extension OriStore {
    /// The page's expandable rows, with their depth and whether they are open.
    private func containers(in page: String) -> [(key: DisclosureKey, depth: Int, expanded: Bool)] {
        rows(page).compactMap { row in
            if case .item(let item) = row.kind, item.expandable { return (item.key, row.depth, item.expanded) }
            return nil
        }
    }

    /// Expands every closed container the page shows, `count` times over, loading each layer before the next.
    func expandLayers(in page: String, _ count: Int) async {
        for _ in 0..<count {
            let closed = containers(in: page).filter { !$0.expanded }
            if closed.isEmpty { return }
            for container in closed { await expand(container.key) }
            await loadShown()
            for row in rows(page) { if case .loading(let path) = row.kind { await loadExpansion(path, page: page) } }
        }
    }

    func collapseDeepest(in page: String) {
        let open = containers(in: page).filter(\.expanded)
        guard let deepest = open.map(\.depth).max() else { return }
        for container in open where container.depth == deepest { collapse(container.key) }
    }

    func collapseAll(in page: String) {
        for container in containers(in: page) where container.expanded { collapse(container.key) }
    }
}

// MARK: Cards and icons

/// Cards and Icons: each entry once as a tile (LAY-01), with the row's own menu on press and hold.
struct OriGridView: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @ObservedObject private var options = OriViewOptions.shared

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(sections) { section in
                    if let title = section.title {
                        HStack(spacing: 6) {
                            Text(title).font(.headline)
                            Text("\(section.count)").foregroundStyle(.secondary)
                        }
                        .padding(.top, 8)
                    }
                    LazyVGrid(columns: columns, spacing: options.layout == .cards ? 12 : 22) {
                        ForEach(section.rows) { row in
                            Group {
                                if options.layout == .cards { CardTile(row: row) } else { IconTile(row: row) }
                            }
                            .rowActions(row)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .syncRefreshable { await store.refresh() }
        .background(options.layout == .cards ? Color(.systemGroupedBackground) : Color(.systemBackground))
        .accessibilityIdentifier("grid-\(options.layout.rawValue)")
    }

    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: options.layout == .cards ? 12 : 8), count: options.layout == .cards ? 2 : 3)
    }

    private struct Tiles: Identifiable {
        let id: String
        let title: String?
        let count: Int
        var rows: [OriRow] = []
    }

    /// The page's rows as tiles, in the groups `ori-view` built; an entry's expansion has no tile.
    private var sections: [Tiles] {
        var sections = [Tiles(id: "", title: nil, count: 0)]
        for row in store.rows(path) {
            if case .group = row.kind {
                sections.append(Tiles(id: row.id, title: row.node?.label, count: row.node?.count ?? 0))
            } else if row.depth == 0, tile(for: row) {
                sections[sections.count - 1].rows.append(row)
            }
        }
        return sections
    }

    private func tile(for row: OriRow) -> Bool {
        switch row.kind {
        case .item, .text, .heading: true
        default: false
        }
    }
}

struct CardTile: View {
    let row: OriRow
    /// A Kanban card: denser, with no minimum height, a title of up to three lines and a summary of two.
    var board = false
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        let (item, title, summary) = content
        Button { if let item { nav.open(item, query: row.query) } } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    if let item { TileGlyph(item: item, glyph: row.node?.part(.glyph), todo: row.todo, size: 22) }
                    Text(title).font(.headline).lineLimit(board ? 3 : 1).foregroundStyle(.primary)
                }
                if let summary { Text(summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(board ? 2 : 4).multilineTextAlignment(.leading) }
            }
            .padding(board ? 10 : 12)
            .frame(maxWidth: .infinity, minHeight: board ? nil : 136, alignment: .topLeading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(title)
    }

    private var content: (OriItem?, String, String?) {
        switch row.kind {
        case .item(let item):
            let next = item.item.isTodo ? item.item.frontmatter["next"]?.string : nil
            let description = item.item.frontmatter["description"]?.string ?? next ?? (item.item.isContainer ? nil : item.item.renderedText)
            return (item.item, item.item.label, description?.trimmed)
        case .text(let item, _): return (nil, item.renderedText ?? "", nil)
        case .heading(let item, _, _, _): return (nil, item.headingText, nil)
        default: return (nil, "", nil)
        }
    }
}

private struct IconTile: View {
    let row: OriRow
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        let (item, title) = content
        Button { if let item { nav.open(item, query: row.query) } } label: {
            VStack(spacing: 6) {
                Group {
                    if let item { TileGlyph(item: item, glyph: row.node?.part(.glyph), todo: row.todo, size: 56) } else { Image(systemName: "text.alignleft").font(.system(size: 40)).foregroundStyle(.secondary) }
                }
                .frame(height: 72)
                Text(title).font(.footnote).multilineTextAlignment(.center).lineLimit(2).foregroundStyle(.primary)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    private var content: (OriItem?, String) {
        switch row.kind {
        case .item(let item): (item.item, item.item.label)
        case .text(let item, _): (nil, item.renderedText ?? "")
        case .heading(let item, _, _, _): (nil, item.headingText)
        default: (nil, "")
        }
    }
}

/// An entry's glyph at tile size: a todo keeps its state shape and completes on a tap, Markdown is a document, folders are the Files folder.
struct TileGlyph: View {
    let item: OriItem
    /// The row's glyph node, which a todo's shape is drawn from; outside a page's rows there is none and `ori-view`'s state of the item stands in.
    var glyph: ScreenNode?
    var todo: TodoRowState?
    let size: CGFloat
    @EnvironmentObject private var store: OriStore

    var body: some View {
        if item.isTodo {
            let live = store.predicted[item.path] == nil ? todo ?? item.todoRow : nil
            if let drawn = glyph?.todoGlyph, store.predicted[item.path] == nil {
                TodoGlyph(state: drawn.state, agent: drawn.agent, mark: drawn.mark, size: size)
            } else {
                TodoGlyph(state: store.state(of: item, todo: todo), agent: live?.agentState, mark: live?.linkMark, size: size)
            }
        } else if let emoji = item.emoji {
            Text(emoji).font(.system(size: size))
        } else if item.type == "decision" {
            DecisionGlyph(status: item.decisionStatus, size: size)
        } else {
            switch item.kind {
            case .folder: Image(systemName: "folder.fill").font(.system(size: size * 1.1)).foregroundStyle(.tint)
            case .markdown: Image(systemName: "doc.text.fill").font(.system(size: size)).foregroundStyle(.gray)
            case .link: Image(systemName: "arrow.up.right.square.fill").font(.system(size: size)).foregroundStyle(.tint)
            case .database: Image(systemName: "cylinder.split.1x2.fill").font(.system(size: size)).foregroundStyle(.tint)
            default: Image(systemName: "doc.fill").font(.system(size: size)).foregroundStyle(.gray)
            }
        }
    }
}
