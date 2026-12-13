import SwiftUI

struct TrashEntry: Decodable, Identifiable, Hashable {
    let id: String
    let command: String
    let removedAt: String
    let originalPath: String

    var name: String { (originalPath as NSString).lastPathComponent }
    var folder: String { (originalPath as NSString).deletingLastPathComponent }
    var removed: Date { Self.parse(removedAt) ?? .distantPast }

    private static func parse(_ text: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
}

extension OriAPI {
    private struct TrashList: Decodable { let entries: [TrashEntry] }
    private struct IDs: Encodable { let ids: [String] }

    func trash() async throws -> [TrashEntry] {
        try JSONDecoder().decode(TrashList.self, from: try await transport.call("/trash/list", body: Data("{}".utf8))).entries
    }

    func restoreTrash(_ ids: [String]) async throws {
        _ = try await transport.call("/trash/restore", body: JSONEncoder().encode(IDs(ids: ids)))
    }

    func deleteTrash(_ ids: [String]) async throws {
        _ = try await transport.call("/trash/delete-permanently", body: JSONEncoder().encode(IDs(ids: ids)))
    }
}

/// Trash (ORG-06, ORG-09): removed entries by day, each with where it was and how it was removed. Restore, reveal the original folder, or delete permanently after a confirmation naming exactly what goes.
struct OriTrashView: View {
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @State private var entries: [TrashEntry] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var selection: Set<String> = []
    @State private var editing = false
    @State private var deleting: [TrashEntry] = []
    @State private var emptying = false

    var body: some View {
        List(selection: $selection) {
            ForEach(days, id: \.day) { day in
                Section(day.title) {
                    ForEach(day.entries) { entry in
                        row(entry)
                            .swipeActions(edge: .leading) {
                                Button { Task { await restore([entry]) } } label: { Label("Restore", systemImage: "arrow.uturn.backward") }.tint(.green)
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { deleting = [entry] } label: { Label("Delete", systemImage: "trash") }
                            }
                            .contextMenu {
                                Button { Task { await restore([entry]) } } label: { Label("Restore", systemImage: "arrow.uturn.backward") }
                                Button { nav.openPage(entry.folder) } label: { Label("Reveal Original Folder", systemImage: "folder") }
                                Button(role: .destructive) { deleting = [entry] } label: { Label("Delete Permanently", systemImage: "trash") }
                            }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .environment(\.editMode, .constant(editing ? .active : .inactive))
        .inlineTitle("Trash", caption: nil, menuEnabled: false) { EmptyView() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(editing ? "Done" : "Select") { editing.toggle(); selection = [] }.disabled(entries.isEmpty)
            }
            if !editing {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button(role: .destructive) { emptying = true } label: { Label("Empty Trash…", systemImage: "trash") }.disabled(entries.isEmpty)
                    } label: { Label("More", systemImage: "ellipsis") }
                }
            }
            if editing {
                ToolbarItemGroup(placement: .bottomBar) {
                    Button("Restore") { Task { await restore(chosen) } }.disabled(selection.isEmpty)
                    Spacer()
                    Button("Delete", role: .destructive) { deleting = chosen }.disabled(selection.isEmpty)
                }
            }
        }
        .searchBar(page: nil, hidden: editing)
        .overlay {
            if let error, entries.isEmpty {
                ContentUnavailableView {
                    Label("Could Not Load", systemImage: "exclamationmark.triangle")
                } description: { Text(error) } actions: {
                    Button("Retry") { Task { await load() } }.buttonStyle(.borderedProminent)
                }
            } else if loaded, entries.isEmpty {
                ContentUnavailableView("Trash Is Empty", systemImage: "trash", description: Text("Deleted items are listed here."))
            } else if !loaded {
                ProgressView()
            }
        }
        .confirmationDialog(confirmation.scope, isPresented: Binding(get: { !deleting.isEmpty }, set: { if !$0 { deleting = [] } }), titleVisibility: .visible) {
            Button("Delete Permanently", role: .destructive) { let targets = deleting; Task { await delete(targets) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(confirmation.warning)
        }
        .confirmationDialog("Empty the whole Trash?", isPresented: $emptying, titleVisibility: .visible) {
            Button("Delete \(entries.count) Items Permanently", role: .destructive) { Task { await delete(entries) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This cannot be undone. Folders, todos, and queries include everything inside them.")
        }
        .syncRefreshable { await load() }
        .task { await load() }
        .banner()
    }

    private func row(_ entry: TrashEntry) -> some View {
        HStack(spacing: 12) {
            Image(systemName: entry.name.contains(".") ? "doc" : "folder").foregroundStyle(.secondary).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.name).lineLimit(1)
                Text(entry.folder.isEmpty ? store.workspaceName : ([store.workspaceName] + entry.folder.split(separator: "/").map(String.init)).joined(separator: " › "))
                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(entry.removed, format: .dateTime.hour().minute())
                Text(entry.command == "Cut" ? "Cut" : "Deleted")
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(entry.name)
        .tag(entry.id)
    }

    private var chosen: [TrashEntry] { entries.filter { selection.contains($0.id) } }

    private var confirmation: (scope: String, warning: String) {
        let warning = "This cannot be undone. Folders, todos, and queries include everything inside them."
        guard let first = deleting.first else { return ("", warning) }
        if deleting.count == 1 { return ("Delete \(first.name) at /\(first.originalPath) permanently?", warning) }
        let named = deleting.prefix(3).map { "\($0.name) (/\($0.originalPath))" }.joined(separator: ", ")
        return ("Delete \(deleting.count) entries permanently: \(named)\(deleting.count > 3 ? " and \(deleting.count - 3) more" : "")?", warning)
    }

    private var days: [(day: Date, title: String, entries: [TrashEntry])] {
        let calendar = Calendar.current
        let byDay = Dictionary(grouping: entries) { calendar.startOfDay(for: $0.removed) }
        return byDay.keys.sorted(by: >).map { day in
            let title = calendar.isDateInToday(day) ? "Today" : calendar.isDateInYesterday(day) ? "Yesterday" : day.formatted(.dateTime.month(.abbreviated).day())
            return (day, title, byDay[day]!.sorted { $0.removed > $1.removed })
        }
    }

    private func load() async {
        do {
            entries = try await store.api.trash()
            error = nil
        } catch where error.isCancellation {
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }

    private func restore(_ targets: [TrashEntry]) async {
        await act("restore") { try await store.api.restoreTrash(targets.map(\.id)) }
    }

    private func delete(_ targets: [TrashEntry]) async {
        deleting = []
        await act("delete") { try await store.api.deleteTrash(targets.map(\.id)) }
    }

    private func act(_ verb: String, _ run: () async throws -> Void) async {
        do {
            try await run()
            selection = []
            editing = false
            await load()
            await store.refresh()
        } catch where !error.isCancellation {
            store.banner = "Could not \(verb): \(error.localizedDescription)"
        } catch {}
    }
}
