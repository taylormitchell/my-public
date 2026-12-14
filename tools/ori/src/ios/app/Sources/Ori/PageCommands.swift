import SwiftUI

/// The opened folder's, todo's or query's own commands in its title menu, above the folders Up goes to, as Files puts a folder's commands under its title (WSP-04, ORG-04, PRE-03): what the web's header menu offers for the item on a phone, each asked of `ori-view` for the page's `header:<path>` key, so availability and labels are the shared rules'. Which commands are listed is chosen here, as the web's header menu still chooses its own.
struct PageCommandItems: View {
    let path: String
    var item: OriItem? = nil
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter

    var body: some View {
        let page = PageCommands(path: path, item: item, store: store, nav: nav, presenter: presenter)
        if let found = page.entries() {
            Section(page.title(found.0)) {
                ForEach(found.1, id: \.key) { entry in
                    CommandButton(entry: entry) { page.perform($0, found.0) }
                }
                Button { presenter.sheet = .commands(paths: [found.0.id]) } label: { Label("More…", systemImage: "ellipsis.circle") }
            }
        }
    }
}

/// The opened page's own commands, for its title menu and the palette's section for the page.
@MainActor
struct PageCommands {
    let path: String
    var item: OriItem? = nil
    let store: OriStore
    let nav: OriNav
    let presenter: OriPresenter

    /// The web's phone page sheet (`PAGE_ROWS` with Add to favourites) after a todo's Complete and Schedule, Delete last.
    private static let ids = ["item.complete", "todo.schedule.set", "todo.schedule.clear", "item.edit", "item.rename-file", "item.copy", "item.move-to", "item.favourite", "item.message-assignee", "item.remove"]

    private var runner: CommandRunner { CommandRunner(store: store, nav: nav, presenter: presenter) }

    /// The page's target and the commands `ori-view` makes available for it, in menu order.
    func entries() -> (CommandTarget, [CommandEntry])? {
        guard let target = store.pageTarget(path, item: item), let commands = runner.commands([target]) else { return nil }
        let entries = Self.ids.compactMap { commands.info($0) }.filter(\.available).map {
            CommandEntry(id: $0.id, label: $0.label, hint: $0.hint, current: $0.current, destructive: $0.id == "item.remove" && $0.destructive != false, slot: nil, icon: $0.icon)
        }
        return (target, entries)
    }

    /// Every command `ori-view` offers for the opened item that this client runs, in its sheet's order, for the palette.
    func all() -> (CommandTarget, [CommandEntry])? {
        guard let target = store.pageTarget(path, item: item), let sheet = runner.commands([target])?.phone else { return nil }
        var seen: Set<String> = []
        let entries = (sheet.strip + sheet.rows + sheet.more.flatMap(\.actions) + sheet.pinned).filter { $0.id != nil && $0.id != "todo.status" && seen.insert($0.key).inserted }
        return (target, entries)
    }

    func title(_ target: CommandTarget) -> String {
        target.isTodo ? "This Todo" : target.kind != .folder ? "This File" : store.listings[path]?.directory.hasQuery == true ? "This Query" : "This Folder"
    }

    func perform(_ id: String, _ target: CommandTarget) {
        switch id {
        case "item.edit", "item.rename-file": PageRenaming.shared.begin(target)
        case "item.move-to":
            presenter.followMove = (path, !target.item.isContainer)
            runner.run(id, [target])
        case "item.remove":
            // Deleting the opened item leaves its page (ORG-07).
            Task {
                do {
                    _ = try await store.api.remove([path])
                    nav.leave()
                    let history = store.history
                    Notices.shared.show("Deleted “\(target.label)”", action: "Undo") { await history.undo() }
                } catch where !error.isCancellation {
                    store.banner = "Could not delete: \(error.localizedDescription)"
                } catch {}
            }
        default: runner.run(id, [target])
        }
    }
}

extension OriStore {
    /// The opened item of `path` as a command target, its row standing for itself in its parent. A file page passes the `item` it read, as a file has no listing.
    func pageTarget(_ path: String, item opened: OriItem? = nil) -> CommandTarget? {
        guard !path.isEmpty, let item = listings[path]?.directory ?? opened else { return nil }
        let parent = (path as NSString).deletingLastPathComponent
        return CommandTarget(id: "header:\(path)", entryPath: path, item: item, symlink: false, kind: item.targetKind, hostKind: "directory", hostPath: parent, key: nil, page: RowPage(path: path, zoom: nil))
    }
}

extension OriNav {
    /// Leaves the opened page for the one under it.
    func leave() {
        if !self.path.isEmpty { self.path.removeLast() }
    }

    /// Shows `to` in place of the opened page or file after the item moved or was renamed (NAV-11).
    func follow(to path: String, file: Bool = false) {
        guard !self.path.isEmpty else { return }
        self.path.removeLast()
        self.path.append(file ? OriRoute.file(path) : OriRoute.page(path))
    }
}

/// Rename for the opened item, in an alert as a row's Rename: a todo or folder by its title (PRE-03), and the page follows a new path.
@MainActor
final class PageRenaming: ObservableObject {
    static let shared = PageRenaming()

    @Published var target: CommandTarget?
    @Published var text = ""

    private func byTitle(_ target: CommandTarget) -> Bool { target.isTodo || target.kind == .folder }

    func begin(_ target: CommandTarget) {
        text = byTitle(target) ? target.item.label : target.item.name
        self.target = target
    }

    /// `target` is taken when Rename is pressed, since the alert clears it as it closes.
    func save(_ target: CommandTarget?, store: OriStore, nav: OriNav) async {
        guard let target else { return }
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text != (byTitle(target) ? target.item.label : target.item.name) else { return }
        do {
            let renamed = try await store.api.rename(target.entryPath, to: text, field: byTitle(target) ? "title" : "name")
            if let renamed, renamed != target.entryPath {
                await store.load(renamed)
                nav.follow(to: renamed, file: !target.item.isContainer)
            }
            await store.refresh()
        } catch where !error.isCancellation {
            store.banner = "Could not rename: \(error.localizedDescription)"
        } catch {}
    }
}

struct PageRenameAlert: ViewModifier {
    @ObservedObject private var renaming = PageRenaming.shared
    @ObservedObject private var query = QueryEditing.shared
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav

    func body(content: Content) -> some View {
        content.alert("Rename", isPresented: Binding(get: { renaming.target != nil }, set: { if !$0 { renaming.target = nil } })) {
            TextField("Name", text: $renaming.text)
            Button("Cancel", role: .cancel) {}
            Button("Rename") {
                let target = renaming.target
                Task { await renaming.save(target, store: store, nav: nav) }
            }
        }
        .alert("Query", isPresented: Binding(get: { query.path != nil }, set: { if !$0 { query.path = nil } })) {
            TextField("Expression", text: $query.text).autocorrectionDisabled().textInputAutocapitalization(.never)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let path = query.path
                Task { await query.save(path, store: store) }
            }
        } message: {
            Text("Which items it lists, such as type:todo status:ready")
        }
    }
}
