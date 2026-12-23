import SwiftUI

/// What the workspace settings hold, as /config returns them.
struct OriWorkspaceSettings: Codable, Equatable {
    var hidden: String
    var filter: String
    var defaultParent: String
    var todoParent: String
    var viewParent: String
    var notesParent: String
    var opencodeServers: [String]
}

/// What the settings form reads and writes from `/config` beside the settings above (WSP-04): the display settings and each integration's settings.
struct OriFormSettings: Decodable {
    let display: JSONValue
    let integrations: JSONValue
}

extension OriAPI {
    private struct SettingsUpdate: Encodable { let patch: [String: JSONValue]; let expected: OriWorkspaceSettings }

    func settings() async throws -> OriWorkspaceSettings {
        try JSONDecoder().decode(OriWorkspaceSettings.self, from: try await transport.get("/config"))
    }

    func formSettings() async throws -> OriFormSettings {
        try JSONDecoder().decode(OriFormSettings.self, from: try await transport.get("/config"))
    }

    /// Saves the settings; `form` holds the `display` and `integrations` the settings form changed, merged into the patch.
    func updateSettings(_ patch: OriWorkspaceSettings, expected: OriWorkspaceSettings, form: [String: JSONValue] = [:]) async throws {
        var fields = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(patch))
        fields.merge(form) { _, changed in changed }
        _ = try await transport.call("/settings/update", body: JSONEncoder().encode(SettingsUpdate(patch: fields, expected: expected)))
    }
}

/// The items opened lately, for Recent in search (VIS-08); kept on this device.
enum OriRecents {
    private static let key = "ori:recents"

    /// Until when a jump's own record stands: the pages a replaced stack builds under the result appear too, and are not opened by the user.
    private static var settling = Date.distantPast

    static var paths: [String] { UserDefaults.standard.stringArray(forKey: key) ?? [] }

    static func note(_ path: String) {
        guard Date() > settling else { return }
        put(path)
    }

    /// A jump from `from` to `to`: the page left goes first, as `to` is shown and left out of Recent while open.
    static func jump(from: String?, to: String) {
        put(to)
        if let from { put(from) }
        settling = Date().addingTimeInterval(1)
    }

    private static func put(_ path: String) {
        guard !path.isEmpty else { return }
        UserDefaults.standard.set(Array(([path] + paths.filter { $0 != path }).prefix(12)), forKey: key)
    }
}

/// A command search offers beside items, by its catalogue id (`commands.ts`). Each runs the action the web's command of the same name does.
enum SearchCommand: String, CaseIterable {
    case quickNote = "item.quick-note", newQuery = "query.create", workspaceRoot = "nav.root", todos = "nav.todos", views = "nav.views", notes = "nav.notes"
    case undo = "history.undo", redo = "history.redo", refresh = "view.refresh", refreshIndex = "index.refresh", openTrash = "trash.open", settings = "settings.workspace", help = "help.open"

    var label: String {
        switch self {
        case .quickNote: "Quick Note"
        case .newQuery: "New Query"
        case .workspaceRoot: "Go to Workspace Root"
        case .todos: "Go to Todos"
        case .views: "Go to Views"
        case .notes: "Go to Notes"
        case .undo: "Undo"
        case .redo: "Redo"
        case .refresh: "Refresh"
        case .refreshIndex: "Refresh Index"
        case .openTrash: "Open Trash"
        case .settings: "Workspace Settings"
        case .help: "Help"
        }
    }

    var symbol: String {
        switch self {
        case .quickNote: "square.and.pencil"
        case .newQuery: "line.3.horizontal.decrease.circle"
        case .workspaceRoot: "externaldrive"
        case .todos: "checkmark.square"
        case .views: "line.3.horizontal.decrease.circle"
        case .notes: "note.text"
        case .undo: "arrow.uturn.backward"
        case .redo: "arrow.uturn.forward"
        case .refresh: "arrow.clockwise"
        case .refreshIndex: "arrow.triangle.2.circlepath"
        case .openTrash: "trash"
        case .settings: "gearshape"
        case .help: "questionmark.circle"
        }
    }

    func matches(_ query: String) -> Bool {
        query.lowercased().split(separator: " ").allSatisfy { label.lowercased().contains($0) }
    }
}

@MainActor
func run(_ command: SearchCommand, store: OriStore, nav: OriNav, presenter: OriPresenter) async {
    Trace.shared.note("do", "\(command.rawValue) from search")
    switch command {
    case .quickNote: await nav.openQuickNote(store: store)
    case .newQuery: presenter.sheet = .newQuery(parent: (try? await store.api.settings())?.viewParent ?? "views")
    case .workspaceRoot: nav.openPage("")
    case .todos: if let path = try? await store.api.settings().todoParent { nav.openPage(path) }
    case .views: if let path = try? await store.api.settings().viewParent { nav.openPage(path) }
    case .notes: if let path = try? await store.api.settings().notesParent { nav.openPage(path) }
    case .undo: await store.history.undo()
    case .redo: await store.history.redo()
    case .refresh: await store.refresh()
    case .refreshIndex:
        do {
            _ = try await store.api.transport.call("/index/refresh", body: Data("{}".utf8))
            await store.refresh()
        } catch where !error.isCancellation {
            store.banner = "Could not refresh the index: \(error.localizedDescription)"
        } catch {}
    case .openTrash: nav.path.append(OriRoute.trash)
    case .settings: presenter.sheet = .settings
    case .help: presenter.sheet = .help
    }
}

extension OriNav {
    /// Quick note: creates the note and opens it straight into the editor (NEW-10).
    func openQuickNote(store: OriStore) async {
        do {
            let settings = try await store.api.settings()
            let path = try await store.api.createQuickNote(parent: settings.notesParent)
            await store.load(settings.notesParent)
            self.path.append(OriRoute.note(path))
        } catch where !error.isCancellation {
            store.banner = "Could not create the note: \(error.localizedDescription)"
        } catch {}
    }
}

/// Fills Home while the search field is active: Recent and commands while empty, then Commands and Items (VIS-08).
struct OriSearchLayer: View {
    let query: String
    @Environment(\.isSearching) private var searching

    var body: some View {
        if searching { OriSearchResults(query: query) }
    }
}

private struct OriSearchResults: View {
    let query: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @State private var items: [OriItem] = []
    @State private var recents: [OriItem] = []
    @State private var failure: String?

    var body: some View {
        let text = query.trimmingCharacters(in: .whitespaces)
        List {
            if text.isEmpty {
                if !recents.isEmpty {
                    Section("Recent") {
                        ForEach(recents) { SearchItemRow(item: $0) }
                    }
                }
                Section("Commands") {
                    ForEach(SearchCommand.allCases, id: \.self) { CommandRow(command: $0) }
                }
            } else {
                let commands = SearchCommand.allCases.filter { $0.matches(text) }
                if !commands.isEmpty {
                    Section("Commands") {
                        ForEach(commands, id: \.self) { CommandRow(command: $0) }
                    }
                }
                Section("Items") {
                    ForEach(items) { SearchItemRow(item: $0) }
                    if items.isEmpty, failure == nil { Text("No items").foregroundStyle(.secondary) }
                    if let failure { Text(failure).foregroundStyle(.secondary) }
                }
            }
        }
        .listStyle(.plain)
        .background(Color(.systemBackground))
        .task(id: text) {
            guard !text.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            do {
                items = try await store.api.search(text)
                failure = nil
            } catch where error.isCancellation {
            } catch {
                failure = error.localizedDescription
            }
        }
        .task(id: text.isEmpty) {
            guard text.isEmpty else { return }
            let api = store.api
            recents = await withTaskGroup(of: (Int, OriItem?).self) { group in
                for (index, path) in OriRecents.paths.enumerated() { group.addTask { (index, try? await api.get(path)) } }
                var found: [(Int, OriItem)] = []
                for await (index, item) in group { if let item { found.append((index, item)) } }
                return found.sorted { $0.0 < $1.0 }.map(\.1)
            }
        }
    }
}

private struct CommandRow: View {
    let command: SearchCommand
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter

    var body: some View {
        Button { Task { await run(command, store: store, nav: nav, presenter: presenter) } } label: {
            Label { Text(command.label) } icon: { Image(systemName: command.symbol).foregroundStyle(.tint).frame(width: 28) }
        }
        .buttonStyle(.plain)
    }
}

/// A result: glyph, name and the parent path under it, so the path needs no ellipsis at the start.
struct SearchItemRow: View {
    let item: OriItem
    var onPick: ((OriItem) -> Void)?
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        Button {
            if let onPick { onPick(item) } else { nav.jump(to: item) }
        } label: {
            HStack(spacing: 12) {
                TileGlyph(item: item.resolved, size: 20).frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.label).lineLimit(1)
                    if !parentPath.isEmpty { Text(parentPath).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.label)
    }

    private var parentPath: String {
        let parts = item.path.split(separator: "/").dropLast()
        return parts.isEmpty ? "my" : (["my"] + parts.map(String.init)).joined(separator: " › ")
    }
}

/// Search for one item to act on: a link target (NEW-05, LNK-01).
struct OriItemChooser: View {
    let title: String
    var containersOnly = false
    let onPick: (OriItem) -> Void
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var items: [OriItem] = []

    var body: some View {
        NavigationStack {
            List {
                ForEach(items.filter { !containersOnly || $0.isContainer }) { SearchItemRow(item: $0, onPick: onPick) }
            }
            .listStyle(.plain)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Items")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task(id: query) {
                guard let text = query.trimmed else { items = []; return }
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
                items = (try? await store.api.search(text)) ?? []
            }
        }
        .presentationDetents([.large])
        .environmentObject(store)
    }
}
