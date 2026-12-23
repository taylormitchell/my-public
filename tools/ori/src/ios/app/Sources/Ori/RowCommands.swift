import SwiftUI

/// The quick dates the menu tiles, swipes and More offer; the raw values are the service's `schedule-many` actions and the suffix of `todo.schedule.<pick>`.
enum SchedulePick: String, CaseIterable {
    case today, tomorrow, later
    case thisWeekend = "this-weekend", nextWeek = "next-week"
}

/// One row of a menu or sheet as `ori-view` composed it: a command by `id` with its label, hint and current flag resolved, or a row the client fills (`slot`) or names itself.
struct CommandEntry: Decodable {
    let id: String?
    let label: String
    let hint: String?
    let current: Bool?
    let destructive: Bool?
    let slot: String?
    let icon: String?
    /// On a row of More: its label with the path of the submenu it came from.
    var family: String?

    var key: String { id ?? "~\(label)" }
}

struct CommandSection: Decodable {
    let title: String?
    let actions: [CommandEntry]
}

/// A phone sheet (PA-02): the tiles, the rows under them, what More lists in sections, and what stays pinned last.
struct PhoneCommands: Decodable {
    let strip: [CommandEntry]
    let rows: [CommandEntry]
    let more: [CommandSection]
    let pinned: [CommandEntry]
}

/// What one command offers for the rows asked about.
struct CommandInfo: Decodable {
    let id: String
    let label: String
    let hint: String?
    let current: Bool?
    let available: Bool
    let reason: String?
    let destructive: Bool?
    let icon: String?
}

/// What Remove does to the targets (ORG-04): the rows `/view/remove` takes, and whether it does anything but delete.
struct RemovePlan: Decodable {
    let rows: [RemoveRow]
    let differs: Bool
}

struct RemoveRow: Codable {
    let delete: String?
    let link: Bool?
    let unmatch: RemoveMatch?
}

/// What Move does to one row (ORI-213): moves the entry that lives on the page, or links the item at the destination and takes its query match's fact away.
struct MoveRow: Codable {
    let move: String?
    let link: String?
    let unmatch: RemoveMatch?
}

struct RemoveMatch: Codable {
    let path: String
    let query: String
}

/// What `ori-view` answers to one `commands` call: every command's availability, label and hint for the rows, and the phone sheet they get.
struct RowCommands: Decodable {
    let commands: [CommandInfo]
    let phone: PhoneCommands?
    let remove: RemovePlan?
    /// What Delete does: deletes the item each row is, and only the link on a link row.
    let delete: RemovePlan?
    /// What Cut does: Remove's plan where a query match has a fact to take away, else Delete's.
    let cut: RemovePlan?
    let move: [MoveRow]?
    /// Commands the sheets do not list, which a search of More… still finds.
    let unlisted: [String]?

    func info(_ id: String) -> CommandInfo? { commands.first { $0.id == id } }
    func isAvailable(_ id: String) -> Bool { info(id)?.available ?? false }
}

/// What a command acts on: one entry of a page, as the row shows it. `entryPath` is where it is placed, which Remove, Move and Rename act on; `item` is what it shows, which todo commands act on.
struct CommandTarget: Identifiable {
    enum Kind { case todo, folder, heading, text, markdown, link, database, file }

    let id: String
    let entryPath: String
    let item: OriItem
    let symlink: Bool
    let kind: Kind
    let hostKind: String
    let hostPath: String
    let key: DisclosureKey?
    /// The page the row is on, which Move up, Move down, Indent and Outdent answer over.
    let page: RowPage

    var isTodo: Bool { kind == .todo }
    /// What Remove does to the row, from `ori-view`'s rows; nil for a row it only deletes.
    var remove: RowRemove? = nil
    var label: String { kind == .heading ? item.headingText : kind == .text ? (item.renderedText ?? item.name) : item.label }
}

extension OriRow {
    /// The command target a row stands for; nil for the notices that are no entry.
    var target: CommandTarget? {
        func make(_ entry: OriItem, entryPath: String, kind: CommandTarget.Kind, symlink: Bool, host: DisclosureKey, key: DisclosureKey?, remove: RowRemove? = nil) -> CommandTarget {
            CommandTarget(id: id, entryPath: entryPath, item: entry, symlink: symlink, kind: kind, hostKind: host.hostKind, hostPath: host.hostPath, key: key, page: page, remove: remove)
        }
        switch kind {
        case .heading(let item, _, _, let key): return make(item, entryPath: item.path, kind: .heading, symlink: false, host: key, key: key)
        case .text(let item, let key): return make(item, entryPath: item.path, kind: .text, symlink: false, host: key, key: nil)
        case .item(let row):
            return make(row.item, entryPath: row.entryPath, kind: row.item.targetKind, symlink: row.symlink, host: row.key, key: row.key, remove: row.remove)
        default: return nil
        }
    }
}

extension OriItem {
    var targetKind: CommandTarget.Kind {
        switch kind {
        case .todo: .todo
        case .folder: .folder
        case .markdown: .markdown
        case .link: .link
        case .database: .database
        case .file: .file
        }
    }

    /// The lines a menu's preview lists under the title (PA-44).
    var summary: [(symbol: String, text: String)] {
        var lines: [(String, String)] = []
        if let from = frontmatter["schedule"]?["from"]?.string { lines.append(("calendar", "Scheduled \(Dates.groupLabel(from))")) }
        if let by = frontmatter["schedule"]?["by"]?.string { lines.append(("flag", "Due \(Dates.groupLabel(by))")) }
        if let reason = frontmatter["blocked"]?["reason"]?.string { lines.append(("nosign", "Blocked: \(reason)")) }
        if let ask = frontmatter["review"]?["ask"]?.string { lines.append(("smallcircle.filled.circle", ask)) }
        if let label = todoRow?.agentLabel { lines.append(("sparkles", label)) }
        if hasChildren { lines.append(("list.bullet.indent", "Has sub-items")) }
        if let description = frontmatter["description"]?.string { lines.append(("text.alignleft", description.split(separator: "\n").first.map(String.init) ?? description)) }
        return lines
    }
}

/// Runs commands against the service and decides which apply. Views build one from the environment and hand it targets.
@MainActor
struct CommandRunner {
    let store: OriStore
    let nav: OriNav
    let presenter: OriPresenter

    // MARK: Asking

    /// What `ori-view` offers for `targets` (the selection, when `selection`), with the commands this client can run; one call per menu open.
    func commands(_ targets: [CommandTarget], selection: Bool = false) -> RowCommands? {
        let page = targets.first?.page ?? RowPage(path: "", zoom: nil)
        return store.source.commands(page, data: store.rowData(), keys: targets.map(\.id), selection: selection, client: client)
    }

    /// The facts about this client the shared rules read: what it can show and run, and the state of its own favourites.
    private var client: [String: Any] {
        var record: [String: Any] = [
            "platform": "ios", "input": "touch", "picksRows": true,
            "forms": ["schedule", "reminder", "blocked", "comment", "move", "status", "query", "facets", "settings", "help", "trash"],
            "handles": Array(handlers.keys),
            "clipboard": OriClipboard.shared.entries,
        ]
        if let config = store.config { record["config"] = ["favourites": config.favourites] }
        return record
    }

    // MARK: Running

    private func pageRows(_ target: CommandTarget) -> [OriRow] { store.rows(target.page.path, zoom: target.page.zoom) }

    private typealias Handler = (_ targets: [CommandTarget], _ finish: @escaping () -> Void) -> Void

    /// The commands this client runs, by id. Rename and Set Status are the surface's own (`RowActions`, `StatusPicker`), so they have no handler here but are still the client's to offer.
    private var handlers: [String: Handler] {
        var table: [String: Handler] = [
            "item.edit": { _, _ in }, "item.rename-file": { _, _ in }, "todo.status": { _, _ in },
            "item.open": { targets, _ in nav.open(targets[0].item, query: targets[0].key?.query) },
            "nav.reveal": { targets, _ in nav.openPage(targets[0].hostPath) },
            "nav.reveal-target": { targets, _ in nav.openPage((targets[0].item.path as NSString).deletingLastPathComponent) },
            "todo.schedule.set": { targets, _ in presenter.sheet = .schedule(paths: targets.map(\.item.path)) },
            "todo.reminder.set": { targets, _ in presenter.sheet = .details(path: targets[0].item.path, field: "reminder") },
            "todo.block": { targets, _ in presenter.sheet = .details(path: targets[0].item.path, field: "blocked") },
            "comment.add": { targets, _ in
                // A directory takes the comment; any other entry gives it to its directory, about the entry.
                let item = targets[0].item.resolved
                presenter.sheet = item.isContainer ? .addComment(path: item.path) : .addComment(path: (item.path as NSString).deletingLastPathComponent, about: (item.path as NSString).lastPathComponent)
            },
            "item.message-assignee": { targets, _ in presenter.sheet = .messageAssignee(paths: targets.map(\.item.path)) },
            "todo.assign": { targets, _ in presenter.sheet = .assign(paths: targets.map(\.item.path)) },
            "link.details": { targets, _ in presenter.sheet = .linkDetails(paths: targets.map(\.item.path)) },
            "link.open": { targets, finish in open(targets[0].item.openAddress, finish) },
            "link.mark-read": { targets, finish in markRead(targets, finish) },
            "directory.link-from": { targets, _ in
                let page = targets[0].hostPath
                OriComposer.shared.start(.text, in: DraftPlacement(page: page), store: store)
                OriComposer.shared.link(.linked)
            },
            "item.move-to": { targets, _ in
                let rows = commands(targets)?.move
                presenter.sheet = .move(paths: rows?.compactMap { $0.move ?? $0.link } ?? targets.map(\.entryPath), rows: rows?.contains { $0.move == nil } == true ? rows : nil)
            },
            "item.complete": { targets, finish in
                let completing = !targets.allSatisfy { store.state(of: $0.item).isFinished }
                attempt("Could not \(completing ? "complete" : "reopen")", predicting: ["kind": "complete", "paths": targets.map(\.item.path), "completed": completing], finish) { try await store.api.completeMany(targets.map(\.item.path), completed: completing) }
            },
            "item.copy": { targets, finish in
                keep("item.copy", targets, targets.count == 1 ? targets[0].label : "\(targets.count) items")
                finish()
            },
            "item.copy-rendered": { targets, finish in
                pasteboard(targets.map(\.label).joined(separator: "\n"), "Copied text")
                finish()
            },
            "item.copy-links": { targets, finish in
                keep("item.copy-links", targets, targets.count == 1 ? "link" : "\(targets.count) links")
                finish()
            },
            "item.favourite": { targets, finish in
                let path = targets[0].item.path
                let current = store.config?.favourites ?? []
                let updated = current.contains(path) ? current.filter { $0 != path } : current + [path]
                attempt("Could not update favourites", finish) {
                    try await store.writeFavourites(updated, expected: current)
                    await store.loadHome()
                }
            },
            "item.fold-section": { targets, finish in
                if let key = targets[0].key { store.toggleFolded(key) }
                finish()
            },
            "item.edit-text": { targets, finish in
                OriTextEditing.shared.begin(targets[0], store: store)
                finish()
            },
            "view.zoom-in": { targets, finish in
                nav.zoom(targets[0].item, in: targets[0].hostPath)
                finish()
            },
            "item.add-to-section": { targets, finish in
                let first = targets[0]
                OriComposer.shared.start(.text, in: DraftPlacement(page: first.hostPath, relativeTo: store.sectionEnd(page: first.hostPath, heading: first.entryPath)), store: store)
                finish()
            },
            "item.add-inside": { targets, finish in
                let folder = targets[0].item.path
                Task {
                    nav.openPage(folder)
                    await store.load(folder)
                    OriComposer.shared.start(.text, in: DraftPlacement(page: folder), store: store)
                    finish()
                }
            },
            "item.show-as-content": { targets, finish in attempt("Could not change display", finish) { try await store.api.setDisplay(targets.map(\.item.path), to: .content) } },
            "item.show-as-file": { targets, finish in attempt("Could not change display", finish) { try await store.api.setDisplay(targets.map(\.item.path), to: .file) } },
            "item.remove": { targets, finish in remove(targets, finish) },
            "item.delete": { targets, finish in delete(targets, finish) },
            "selection.row": { targets, _ in OriSelection.shown?.begin(with: targets[0].id, rows: pageRows(targets[0])) },
            "selection.section": { targets, _ in
                OriSelection.shown?.begin()
                OriSelection.shown?.selectSection(targets[0].id, rows: pageRows(targets[0]))
            },
            "item.expand": { targets, finish in Task { if let key = targets[0].key { await store.expand(key) }; finish() } },
            "item.collapse": { targets, finish in if let key = targets[0].key { store.collapse(key) }; finish() },
            "item.expand-subtree": { targets, finish in expandSubtree(targets[0], finish) },
            "item.collapse-subtree": { targets, finish in collapseSubtree(targets[0]); finish() },
            "item.insert-below": { targets, finish in insert("item.insert-below", targets, finish) },
            "item.insert-above": { targets, finish in insert("item.insert-above", targets, finish) },
            "item.add-field": { targets, _ in presenter.sheet = .details(path: targets[0].item.path) },
            "item.convert-text-to-todo": { targets, finish in call("Could not make a todo", finish) { try await store.api.convertToTodos(targets.map(\.item.path)) } },
            "item.turn-into-heading": { targets, finish in turnIntoHeading(targets[0], finish) },
            "item.symlink-in": { targets, _ in presenter.sheet = .move(paths: targets.map(\.item.path), operation: .linkInto) },
            "item.move-and-leave-links": { targets, _ in presenter.sheet = .move(paths: targets.map(\.entryPath), operation: .leaveLinks) },
            "item.cut": { targets, finish in cut(targets, finish) },
            "item.paste-below": { targets, finish in paste("item.paste-below", targets, asLink: false, finish) },
            "item.paste-above": { targets, finish in paste("item.paste-above", targets, asLink: false, finish) },
            "item.paste-inside": { targets, finish in paste("item.paste-inside", targets, asLink: false, finish) },
            "item.paste-symlink-below": { targets, finish in paste("item.paste-symlink-below", targets, asLink: true, finish) },
            "item.paste-symlink-above": { targets, finish in paste("item.paste-symlink-above", targets, asLink: true, finish) },
            "item.paste-symlink-inside": { targets, finish in paste("item.paste-symlink-inside", targets, asLink: true, finish) },
            "todo.schedule.clear": { targets, finish in setTodo(targets, ["schedule": .null], failure: "Could not clear the schedule", finish) },
            "todo.unblock": { targets, finish in setTodo(targets, ["blocked": .null], failure: "Could not unblock", finish) },
            "todo.open-url": { targets, finish in open(targets[0].item.url, finish) },
            "todo.copy-url": { targets, finish in copy(targets[0].item.url, "URL", finish) },
            "todo.copy-agent-title": { targets, finish in copy(targets[0].item.assignee?.title, "agent title", finish) },
            "todo.clear-assignee": { targets, finish in setTodo(targets, ["assignee": .null], failure: "Could not clear the assignee", finish) },
            "query.add": { targets, _ in QueryEditing.shared.begin(targets[0].item.path, current: nil) },
            "query.expression": { targets, _ in QueryEditing.shared.begin(targets[0].item.path, current: targets[0].item.frontmatter["query"]?.string) },
            "query.edit": { targets, _ in presenter.sheet = .filter(path: targets[0].item.path) },
            "query.remove": { targets, finish in call("Could not remove the query", finish) { try await store.api.removeQuery(targets[0].item.path); await store.load(targets[0].item.path) } },
            "query.order.clear": { targets, finish in call("Could not clear the manual order", finish) { try await store.api.clearQueryOrder(targets[0].item.path) } },
        ]
        for pick in SchedulePick.allCases {
            table["todo.schedule.\(pick.rawValue)"] = { targets, finish in attempt("Could not schedule", predicting: ["kind": "schedule", "paths": targets.map(\.item.path), "action": pick.rawValue, "today": OriAPI.today], finish) { try await store.api.schedule(targets.map(\.item.path), pick) } }
        }
        return table
    }

    /// Runs a command that needs no further input; Select and Rename are the row's own (`RowActions`).
    func run(_ id: String, _ targets: [CommandTarget], then finish: @escaping () -> Void = {}) {
        guard !targets.isEmpty else { return }
        let handler = handlers[id]
        Trace.shared.note("do", "\(id) \(targets[0].item.path)\(targets.count > 1 ? " and \(targets.count - 1) more" : "")\(handler == nil && store.pluginCommands[id] == nil ? ", which nothing handles" : "")")
        if let handler {
            handler(targets, finish)
        } else if let command = store.pluginCommands[id] {
            runPlugin(command, targets.map(\.item.path), finish)
        }
    }

    /// Mark read: each item's unread update, as its provider keeps it, is seen.
    private func markRead(_ targets: [CommandTarget], _ finish: @escaping () -> Void) {
        let unread = targets.compactMap { [$0.item.assignee?.details, $0.item.linkDetails].compactMap { $0 }.first { $0.unread != nil } }
        call("Could not mark read", finish) {
            for details in unread { if let at = details.unread?.at { try await store.api.markLinkRead(details.uri, at: at) } }
        }
    }

    func setStatus(_ status: TodoState, _ targets: [CommandTarget], then finish: @escaping () -> Void = {}) {
        let items = targets.map(\.item)
        let finishing = status == .done || (status == .ready && items.contains { store.state(of: $0).isFinished })
        let request: [String: Any] = finishing ? ["kind": "complete", "paths": items.map(\.path), "completed": status == .done] : ["kind": "status", "paths": items.map(\.path), "status": status.rawValue]
        attempt("Could not set status", predicting: request, finish) {
            let reopening = status == .ready && items.contains { store.state(of: $0).isFinished }
            if status == .done || reopening {
                try await store.api.completeMany(items.map(\.path), completed: status == .done)
            } else {
                try await store.api.setStatusMany(items.map(\.path), to: status)
            }
        }
    }

    /// Remove (ORG-04): each row's reason for being on the page is undone as `ori-view` planned it, in one undo step, and the notice names what happened.
    private func remove(_ targets: [CommandTarget], _ finish: @escaping () -> Void) {
        removeRows(commands(targets)?.remove, failure: "Could not remove", finish)
    }

    /// Delete (ORG-04): a row that lives here goes to the trash, a link alone; a query match leaves the page as Remove takes it, its item untouched.
    private func delete(_ targets: [CommandTarget], _ finish: @escaping () -> Void) {
        removeRows(commands(targets)?.delete, failure: "Could not delete", finish)
    }

    private func removeRows(_ plan: RemovePlan?, failure: String, _ finish: @escaping () -> Void) {
        guard let plan else { return finish() }
        let hidden = plan.rows.compactMap { $0.delete ?? $0.unmatch?.path }
        attempt(failure, predicting: ["kind": "remove", "paths": hidden], finish) {
            let message = try await store.api.viewRemove(plan.rows)
            let history = store.history
            Notices.shared.show(message, action: "Undo") { await history.undo() }
        }
    }

    private func pasteboard(_ text: String, _ message: String) {
        UIPasteboard.general.string = text
        Notices.shared.show(message)
    }

    /// Makes the request `ori-view` answered with; a `refused` answer says why in the banner.
    func place(_ plan: RowPlacement, failure: String, expanding into: DisclosureKey? = nil, _ finish: @escaping () -> Void) {
        let position = OriAPI.Position(rawValue: plan.position ?? "end") ?? .end
        switch plan.kind {
        case "reorder":
            guard let hostKind = plan.hostKind, let hostPath = plan.hostPath, let paths = plan.paths else { return finish() }
            attempt(failure, predicting: ["kind": "reorder", "hostKind": hostKind, "hostPath": hostPath, "paths": paths, "relativeTo": plan.relativeTo ?? NSNull(), "position": position.rawValue], finish) { try await store.api.reorder(hostKind: hostKind, hostPath: hostPath, paths, relativeTo: plan.relativeTo, position) }
        case "group":
            guard let drop = plan.drop else { return finish() }
            attempt(failure, finish) { try await store.api.drop(drop) }
        case "move":
            guard let parentPath = plan.parentPath, let paths = plan.paths else { return finish() }
            attempt(failure, predicting: ["kind": "move", "paths": paths, "parentPath": parentPath, "relativeTo": plan.relativeTo ?? NSNull(), "position": position.rawValue], finish) {
                try await store.api.move(paths, to: parentPath, relativeTo: plan.relativeTo, position: position)
                if let expand = plan.expand, !expand.expanded { await store.expand(DisclosureKey(hostKind: "directory", hostPath: expand.directoryPath, path: expand.entryPath)) }
                if let into { await store.expand(into) }
            }
        default:
            store.banner = plan.reason
            finish()
        }
    }

    /// Runs a call, refreshes what the page shows, and reports a failure in the page's banner.
    private func attempt(_ failure: String, predicting request: [String: Any]? = nil, _ finish: @escaping () -> Void, _ run: @escaping () async throws -> Void) {
        Task {
            _ = await store.predicting(request, failure: failure, run)
            finish()
        }
    }
}

/// A short message at the bottom of the stack with an optional action, such as Undo after a change or Redo after an Undo (ASY-02).
@MainActor
final class Notices: ObservableObject {
    struct Notice: Identifiable {
        let id = UUID()
        let message: String
        let action: String?
        let perform: (() async -> Void)?
    }

    static let shared = Notices()
    @Published private(set) var current: Notice?

    func show(_ message: String, action: String? = nil, perform: (() async -> Void)? = nil) {
        let notice = Notice(message: message, action: perform == nil ? nil : action, perform: perform)
        current = notice
        Trace.shared.said(message)
        Task {
            try? await Task.sleep(for: .seconds(perform == nil ? 3 : 8))
            if current?.id == notice.id { current = nil }
        }
    }

    func run() {
        guard let perform = current?.perform else { return }
        current = nil
        Task { await perform() }
    }
}

struct NoticeBanner: View {
    @ObservedObject private var notices = Notices.shared

    var body: some View {
        if let notice = notices.current {
            HStack {
                Text(notice.message).font(.subheadline).lineLimit(2)
                Spacer()
                if let action = notice.action { Button(action) { notices.run() }.font(.subheadline.bold()).accessibilityIdentifier(action.lowercased()) }
            }
            .padding(14)
            .glassEffect(.regular, in: .rect(cornerRadius: 20))
            .padding(.horizontal, 16)
            .padding(.bottom, 80)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("notice")
        }
    }
}

/// A command as a menu button: its name, symbol and the note under it; destructive for Delete.
struct CommandButton: View {
    let entry: CommandEntry
    let perform: (String) -> Void

    var body: some View {
        if let id = entry.id {
            Button(role: entry.destructive == true ? .destructive : nil) { perform(id) } label: {
                Label(entry.label, systemImage: CommandSymbol.name(entry))
                if let hint = entry.hint, !hint.isEmpty { Text(hint) }
            }
        }
    }
}

/// The symbol each command this client runs is drawn with.
enum CommandSymbol {
    static func name(_ entry: CommandEntry) -> String {
        switch entry.id ?? "" {
        case "item.open": "arrow.up.forward.square"
        case "nav.reveal", "nav.reveal-target", "item.move-to": "folder"
        case "todo.schedule.today": "sun.max"
        case "todo.schedule.tomorrow": "sunrise"
        case "todo.schedule.later": "arrow.right"
        case "todo.schedule.this-weekend": "sofa"
        case "todo.schedule.next-week": "calendar.badge.clock"
        case "todo.schedule.set": "calendar"
        case "todo.schedule.clear": "calendar.badge.minus"
        case "todo.reminder.set": "bell"
        case "todo.block": "nosign"
        case "item.complete": entry.label == "Reopen" ? "arrow.uturn.backward.square" : "checkmark.square"
        case "todo.status": "square.righthalf.filled"
        case "comment.add": "text.bubble"
        case "selection.row": "checkmark.circle"
        case "item.edit", "item.rename-file": "pencil.line"
        case "item.copy": "doc.on.doc"
        case "item.copy-rendered": "doc.on.clipboard"
        case "item.copy-links": "link"
        case "item.favourite": entry.label.hasPrefix("Remove") ? "star.slash" : "star"
        case "item.fold-section": "chevron.up.chevron.down"
        case "item.show-as-content": "doc.plaintext"
        case "item.show-as-file": "doc"
        case "item.edit-text": "pencil"
        case "view.zoom-in": "arrow.up.left.and.arrow.down.right"
        case "item.add-to-section": "text.insert"
        case "item.add-inside": "plus"
        case "item.remove", "item.delete": "trash"
        case "item.cut": "scissors"
        case "item.paste-below", "item.paste-above", "item.paste-inside": "doc.on.clipboard"
        case "item.paste-symlink-below", "item.paste-symlink-above", "item.paste-symlink-inside", "item.symlink-in": "link.badge.plus"
        case "item.move-and-leave-links": "arrow.right.doc.on.clipboard"
        case "item.insert-above": "arrow.up.to.line"
        case "item.insert-below": "arrow.down.to.line"
        case "item.add-field": "plus.rectangle"
        case "item.expand", "item.expand-subtree": "chevron.down"
        case "item.collapse", "item.collapse-subtree": "chevron.up"
        case "item.convert-text-to-todo": "checkmark.square"
        case "item.turn-into-heading": "number"
        case "selection.section": "checkmark.circle"
        case "todo.unblock": "checkmark.circle.badge.xmark"
        case "todo.open-url", "link.open": "arrow.up.forward.app"
        case "todo.copy-url": "link"
        case "item.message-assignee": "bubble.left.and.text.bubble.right"
        case "link.mark-read": "envelope.open"
        case "link.details": "info.circle"
        case "todo.assign": "person.crop.circle.badge.plus"
        case "directory.link-from": "link.badge.plus"
        case "todo.copy-agent-title": "doc.on.doc"
        case "todo.clear-assignee": "person.crop.circle.badge.xmark"
        case "query.add", "query.expression", "query.edit": "line.3.horizontal.decrease.circle"
        case "query.remove": "xmark.circle"
        case "query.order.clear": "arrow.up.arrow.down"
        default: pluginSymbol(entry.icon)
        }
    }

    /// A plugin command's symbol from the icon name it registered, which the web draws from its own set.
    private static func pluginSymbol(_ icon: String?) -> String {
        switch icon {
        case "bot": "sparkles"
        case "link": "link"
        case "reply": "arrowshape.turn.up.left"
        case "terminal": "terminal"
        case "external-link": "arrow.up.forward.app"
        case "play": "play"
        default: "circle"
        }
    }
}

/// Set Status as a pop-up of the five settable statuses, with `Mixed` when the targets differ.
struct StatusPicker: View {
    let entry: CommandEntry
    let targets: [CommandTarget]
    let runner: CommandRunner
    /// The note under the name; a list row leaves it out, since the pop-up already shows the value.
    var showsHint = true

    var body: some View {
        let states = Set(targets.map { runner.store.state(of: $0.item) })
        Picker(selection: Binding(
            get: { states.count == 1 && TodoState.settable.contains(states.first!) ? states.first! : .ready },
            set: { runner.setStatus($0, targets) }
        )) {
            ForEach(TodoState.settable, id: \.self) { Label($0.label, systemImage: $0.symbol).tag($0) }
        } label: {
            Label(entry.label, systemImage: CommandSymbol.name(entry))
            if showsHint, let hint = entry.hint { Text(hint) }
        }
        .pickerStyle(.menu)
    }
}

/// The tiles of a sheet as one control group, then its rows in a section, with the destructive ones last. `more` adds the More… row that opens the full list.
struct CommandMenuItems: View {
    let sheet: PhoneCommands
    let targets: [CommandTarget]
    let runner: CommandRunner
    let perform: (String) -> Void
    var more: (() -> Void)?

    var body: some View {
        if !sheet.strip.isEmpty {
            ControlGroup { ForEach(sheet.strip, id: \.key) { CommandButton(entry: $0, perform: perform) } }
        }
        Section {
            ForEach(sheet.rows.filter { $0.destructive != true }, id: \.key) { entry in
                if entry.id == "todo.status" { StatusPicker(entry: entry, targets: targets, runner: runner) } else { CommandButton(entry: entry, perform: perform) }
            }
            if let more, !sheet.more.isEmpty { Button(action: more) { Label("More…", systemImage: "ellipsis.circle") } }
        }
        ForEach((sheet.rows + sheet.pinned).filter { $0.destructive == true }, id: \.key) { CommandButton(entry: $0, perform: perform) }
    }
}
