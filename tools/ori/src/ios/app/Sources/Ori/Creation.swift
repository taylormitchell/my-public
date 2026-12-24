import SwiftUI

/// What a draft becomes. A heading is a text draft that starts with its `#` marker, as on the web (NEW-05).
enum DraftKind: String, CaseIterable, Identifiable {
    case text, heading, todo, folder, markdown, file, query

    var id: String { rawValue }

    var label: String {
        switch self {
        case .text: "Text"
        case .heading: "Heading"
        case .todo: "Todo"
        case .folder: "Folder"
        case .markdown: "Markdown Note"
        case .file: "File"
        case .query: "Query"
        }
    }

    var symbol: String {
        switch self {
        case .text: "text.alignleft"
        case .heading: "number"
        case .todo: "square"
        case .folder: "folder"
        case .markdown: "doc.text"
        case .file: "doc"
        case .query: "line.3.horizontal.decrease.circle"
        }
    }

    var placeholder: String {
        switch self {
        case .text, .heading: "New Item"
        case .todo: "New Todo"
        case .folder: "Folder Name"
        case .markdown, .file: "File Name"
        case .query: "Query Name"
        }
    }

    var startText: String { self == .heading ? "# " : "" }

    /// The draft type `ori-view`'s rules use: a heading is a text draft that starts with its marker.
    var draftType: String {
        switch self {
        case .text, .heading: "text"
        case .markdown: "md"
        default: rawValue
        }
    }

    init(draftType: String, text: String) {
        switch draftType {
        case "todo": self = .todo
        case "folder": self = .folder
        case "md": self = .markdown
        case "file": self = .file
        case "query": self = .query
        default: self = RowSource.draft(["event": "heading-level", "text": text]) is Int ? .heading : .text
        }
    }
}

/// Where a draft starts: the top of the page, or under or over an entry, as inside a zoomed section directly under its heading.
struct DraftPlacement: Equatable {
    var page: String
    var relativeTo: String?
    /// Insert above starts the draft over `relativeTo` instead of under it.
    var above = false

    var position: String { relativeTo == nil ? "top" : above ? "above" : "below" }

    /// The insertion `ori-view`'s compose starts a draft at.
    var insertion: [String: Any] {
        var insertion: [String: Any] = ["directoryPath": page, "position": position, "depth": 0]
        insertion["relativeTo"] = relativeTo
        return insertion
    }
}

/// The open draft as `ori-view`'s compose holds it, for the field and the keyboard bar.
struct Draft: Equatable {
    let id: String
    let page: String
    var kind: DraftKind
    var text: String
    /// The row key of the blank text item the draft would replace (NEW-05).
    var replaces: String? = nil
}

/// The page's inline composition over `ori-view`'s compose (ORI-217), which holds the open draft, the submitted ones and edits of
/// existing rows, and places them among the page's rows. This sends each event, mirrors the open draft for its field, and creates
/// what compose's queue hands out, one at a time. Return submits and opens the next draft below it.
@MainActor
final class OriComposer: ObservableObject {
    static let shared = OriComposer()

    private init() { DraftBackspace.install }

    @Published private(set) var draft: Draft?
    /// The row key of a blank text item that goes back to being edited, once its row shows again (NEW-05).
    @Published private(set) var resume: String?
    /// Counts compose's events, so the pages it places rows on build again.
    @Published private(set) var frame = 0

    private var store: OriStore?
    private var running = false
    private var allowBreak = false

    var page: String? { draft?.page }

    /// Sends one event; every event but `state` may change what a page shows, so the pages build again.
    @discardableResult
    private func send(_ event: [String: Any]) -> Any? {
        guard let store, let body = try? JSONSerialization.data(withJSONObject: event), let answer = try? store.source.core.compose(event: String(decoding: body, as: UTF8.self)) else { return nil }
        if event["event"] as? String != "state" { frame += 1 }
        return try? JSONSerialization.jsonObject(with: Data(answer.utf8), options: [.fragmentsAllowed])
    }

    private func mirror(_ draft: Any?, page: String) {
        guard let draft = draft as? [String: Any], let id = draft["id"] as? String else { return self.draft = nil }
        let text = draft["text"] as? String ?? ""
        let replaces = (draft["replacesTextItem"] as? [String: Any])?["rowKey"] as? String
        // A heading draft's field holds only its title; its marker is the draft's `prefix`, which a committed heading row does not draw on iOS either.
        self.draft = Draft(id: id, page: page, kind: DraftKind(draftType: draft["type"] as? String ?? "text", text: (draft["prefix"] as? String ?? "") + text), text: text, replaces: replaces)
    }

    func start(_ kind: DraftKind, in placement: DraftPlacement, store: OriStore) {
        start(kind, on: placement.page, at: placement.insertion, store: store)
    }

    /// Opens a draft on `page` at an insertion `ori-view` answered, leaving the open one first (EDT-04).
    func start(_ kind: DraftKind, on page: String, at insertion: [String: Any], replacing: [String: String]? = nil, store: OriStore) {
        self.store = store
        var insertion = insertion
        insertion["type"] = kind.draftType
        insertion["text"] = kind.startText
        var event: [String: Any] = ["event": "start", "page": page, "insertion": insertion]
        event["replacesTextItem"] = replacing
        let started = send(event) as? [String: Any]
        if (started?["left"] as? [String: Any])?["kind"] as? String == "submit" { run() }
        mirror(started?["draft"], page: page)
    }

    /// Takes what the field now holds and returns what it should hold: compose's `type` turns a text draft into a todo or folder on a typed `[] ` or `> ` and drops it from the text, and a typed heading marker or bullet turns a todo, folder or query draft into text. Return submits it.
    @discardableResult
    func type(_ text: String) -> String {
        guard let draft else { return text }
        if text.contains("\n"), !allowBreak, draft.text.isEmpty, text.count > 1, text.trimmed != nil, draft.kind == .text || draft.kind == .todo {
            // Lines pasted into an empty draft become one text item each (BLK-13).
            mirror((send(["event": "paste", "text": text]) as? [String: Any])?["draft"], page: draft.page)
            finish()
            return ""
        }
        if text.contains("\n"), !allowBreak {
            // Return alone submits what the field holds.
            let line = text.replacingOccurrences(of: "\n", with: "")
            if line != draft.text { _ = self.type(line) }
            submit()
            return ""
        }
        allowBreak = false
        guard text != draft.text else { return text }
        guard let typed = send(["event": "type", "text": text]) as? [String: Any] else { return text }
        mirror(typed["draft"], page: draft.page)
        return self.draft?.text ?? text
    }

    func retype(_ kind: DraftKind) {
        guard let draft else { return }
        let turned = kind == .heading || draft.kind == .heading ? RowSource.draft(["event": "turn-into", "text": draft.text, "heading": kind == .heading]) as? String : nil
        mirror((send(["event": "retype", "type": kind.draftType, "text": turned ?? draft.text]) as? [String: Any])?["draft"], page: draft.page)
    }

    /// A type menu entry (NEW-05): the draft becomes its type with its starting text, or a link to an item or session made where the draft is.
    func choose(_ option: SlashOption) {
        guard let draft else { return }
        switch option.creates {
        case "symlink", "provider-link": link(option.creates == "symlink" ? .item : .linked)
        default: mirror((send(["event": "retype", "type": option.type, "text": option.text]) as? [String: Any])?["draft"], page: draft.page)
        }
    }

    /// Link to item and Link from… (LNK-04): the draft becomes a link and the chooser opens; what is picked is created where the draft is, and a dismissed chooser drops it.
    func link(_ choice: OriTyping.Choice) {
        guard let draft else { return }
        mirror((send(["event": "retype", "type": choice == .item ? "symlink" : "provider-link", "text": ""]) as? [String: Any])?["draft"], page: draft.page)
        OriTyping.shared.choose(choice) { [self] pick in
            switch pick {
            case .item(let item): send(["event": "choose", "choice": ["type": "symlink", "targetPath": item.resolved.path], "text": item.label])
            case .linked(let found): send(["event": "choose", "choice": ["type": "provider-link", "title": found.title, "uri": found.uri], "text": found.title])
            case nil:
                send(["event": "drop"])
                resume = self.draft?.replaces
            }
            finish()
        }
    }

    /// The blank text item `rowKey` is being edited again.
    func resumed(_ rowKey: String) {
        if resume == rowKey { resume = nil }
    }

    /// Backspace in an empty draft (BLK-05): another type goes back to text with its typed prefix, a text draft deletes its line, and a staged replacement leaves the blank text it would have replaced as it was (NEW-05).
    func backspace() {
        guard let draft, let step = send(["event": "backspace"]) as? [String: Any] else { return }
        if step["kind"] as? String == "edit" { return mirror(step["draft"], page: draft.page) }
        self.draft = nil
        if step["restore"] as? Bool == true { resume = draft.replaces }
        if let path = step["trash"] as? String, let store {
            Task { _ = try? await store.api.remove([path]); await store.load(draft.page) }
        }
    }

    /// A type menu entry chosen on the blank text item `item` edited in place (NEW-05): the item gives way to a draft of that type, which replaces it when it commits, and a link opens its chooser first.
    func replace(_ item: OriItem, row key: String, depth: Int, with option: SlashOption, page: String, store: OriStore) {
        let insertion: [String: Any] = ["directoryPath": (item.path as NSString).deletingLastPathComponent, "relativeTo": item.path, "position": "above", "depth": depth]
        let link = option.creates == "symlink" ? OriTyping.Choice.item : option.creates == "provider-link" ? .linked : nil
        start(link == nil ? option.kind : .text, on: page, at: insertion, replacing: ["path": item.path, "rowKey": key], store: store)
        if let link { self.link(link) }
    }

    func insertLineBreak() {
        guard draft != nil else { return }
        allowBreak = true
        draft?.text += "\n"
    }

    /// Return (BLK-03, NEW-04, EDT-06): submits the draft and opens its continuation below it, a list item's with its bullet. Return on an empty line ends composing, as leaving does; one that still needs a name or title stays open.
    func submit() {
        guard let draft else { return }
        // PA-08: the iOS software keyboard has no Escape key, so Return on an empty line ends composing, which leaves the draft as any exit does, and a hardware keyboard's Escape leaves it too; every client passes each exit to `ori-view`'s draft `exit` rule, so an empty draft stays as a blank text on every client. Why: DEC-51b, ORI-195. Reason: software keyboards lack Escape.
        guard draft.text.trimmed != nil || draft.kind == .heading else { return finish() }
        guard let step = send(["event": "enter", "caret": draft.text.utf16.count]) as? [String: Any] else { return }
        switch step["kind"] as? String {
        case "submit":
            mirror(step["next"], page: draft.page)
            run()
        case "close": self.draft = nil
        default:
            mirror(step["draft"], page: draft.page)
            if let message = step["message"] as? String { store?.banner = message }
        }
    }

    /// Leaving the field by any route (EDT-04) ends the draft as compose's `exit` says (EDT-06): an empty one stays as a blank text.
    func finish() {
        guard draft != nil else { return }
        draft = nil
        switch (send(["event": "exit"]) as? [String: Any])?["kind"] as? String {
        case "submit": run()
        case "edit": send(["event": "drop"])
        default: break
        }
    }

    func retry(_ id: String) {
        send(["event": "retry", "id": id])
        run()
    }

    func discard(_ id: String) {
        send(["event": "discard", "id": id])
        run()
    }

    /// Creates the submitted drafts compose hands out, one at a time in submission order; a failed one holds the rest back until Retry.
    private func run() {
        guard !running, let store else { return }
        running = true
        Task {
            defer { running = false }
            while let job = send(["event": "next"]) as? [String: Any], let id = job["id"] as? String {
                let page = job["page"] as? String ?? ""
                do {
                    let path = try await create(job, store: store)
                    send(["event": "created", "id": id, "path": path])
                    await store.load(page)
                    send(["event": "reloaded", "page": page])
                } catch {
                    send(["event": "failed", "id": id, "error": error.localizedDescription])
                    return
                }
            }
        }
    }

    private func create(_ job: [String: Any], store: OriStore) async throws -> String {
        let placement = job["placement"] as? [String: Any] ?? [:]
        let parent = placement["directoryPath"] as? String ?? ""
        let relativeTo = placement["relativeTo"] as? String
        let position = placement["position"] as? String ?? "top"
        let choice = job["choice"] as? [String: Any] ?? [:]
        let text = (job["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if let replaced = (job["replacesTextItem"] as? [String: Any])?["path"] as? String {
            var choice = (job["choice"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
            for field in ["title", "name"] { choice[field] = choice[field]?.trimmingCharacters(in: .whitespacesAndNewlines) }
            if choice["type"] == "md", let name = choice["name"], !name.lowercased().hasSuffix(".md") { choice["name"] = name + ".md" }
            let view = choice["type"] == "todo" ? store.source.creation(RowPage(path: job["page"] as? String ?? parent, zoom: nil), data: store.rowData(), ["kind": "view", "directoryPath": parent, "relativeTo": replaced]) : nil
            return try await store.api.replaceBlank(replaced, directory: parent, choice: choice, view: view.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) })
        }
        switch job["type"] as? String ?? "text" {
        case "symlink":
            return try await store.api.createSymlink(parent: parent, target: choice["targetPath"] as? String ?? "", relativeTo: relativeTo, position: position)
        case "provider-link":
            return try await store.api.createProviderLink(parent: parent, title: choice["title"] as? String ?? text, uri: choice["uri"] as? String ?? "", relativeTo: relativeTo, position: position)
        case "todo":
            // A todo made on a query page or in a group gets the view's fields, and lands in the Todos destination (QRY-13, QRY-14).
            let view = store.source.creation(RowPage(path: job["page"] as? String ?? parent, zoom: nil), data: store.rowData(), ["kind": "view", "directoryPath": parent, "relativeTo": relativeTo ?? NSNull()])
            return try await store.api.create("todo", text: text, parent: parent, relativeTo: relativeTo, position: position, view: view.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) })
        case "text" where job["pasteLines"] as? Bool == true:
            return try await store.api.create("text", text: text, lines: pastedLines(job["text"] as? String ?? ""), parent: parent, relativeTo: relativeTo, position: position)
        case let type:
            return try await store.api.create(type, text: text, parent: parent, relativeTo: relativeTo, position: position)
        }
    }

    /// One text item per nonblank line of pasted text (BLK-13).
    private func pastedLines(_ text: String) -> [String] {
        text.replacingOccurrences(of: "\r\n?", with: "\n", options: .regularExpression).split(separator: "\n", omittingEmptySubsequences: false).map(String.init).filter { $0.trimmed != nil }
    }

    // MARK: Edits of existing rows

    /// A text item's text (`textItem`) or an item's title starts being edited in the row with `key` on `page`.
    func edit(page: String, key: String, path: String, text: String, textItem: Bool, store: OriStore) {
        self.store = store
        send(["event": "edit", "page": page, "key": key, "path": path, "text": text, "textItem": textItem])
    }

    /// The editor of `key` left with `text`: whether to save it. Every row of the item shows `text` from now until the reload after the save shows it.
    func commit(_ key: String, text: String) -> Bool {
        (send(["event": "commit", "key": key, "text": text]) as? [String: Any])?["save"] as? Bool ?? false
    }

    /// The save of `key` answered and `page` reloaded.
    func saved(_ key: String, page: String) {
        send(["event": "saved", "key": key])
        send(["event": "reloaded", "page": page])
    }

    func editFailed(_ key: String, error: String) {
        send(["event": "edit-failed", "key": key, "error": error])
    }

    /// The editor of `key` closed without saving.
    func cancel(_ key: String) {
        send(["event": "cancel", "key": key])
    }

    /// The open draft, the submitted ones and the edits, as compose answers `state`.
    var state: [String: Any] { send(["event": "state"]) as? [String: Any] ?? [:] }
}

extension OriAPI {
    private struct CreateRequest: Encodable {
        var parentPath: String?
        var title: String?
        var name: String?
        var body: String?
        var texts: [String]?
        var targetPath: String?
        var relativeTo: String?
        var position: String?
        var asOf: String?
        var timeZone: String?
        var view: JSONValue?
    }
    private struct Created: Decodable { let path: String }
    private struct CreatedMany: Decodable { let items: [Created] }
    private struct DatabaseRequest: Encodable { let parentPath: String; let name: String }

    /// Creates what a draft of `type` became and returns its path, at the placement compose resolved.
    func create(_ type: String, text: String, lines: [String]? = nil, parent: String, relativeTo: String?, position: String, view: JSONValue? = nil) async throws -> String {
        var request = CreateRequest(parentPath: parent, relativeTo: relativeTo, position: position)
        let operation: String
        switch type {
        case "todo":
            operation = "/todo/create"
            request.title = text
            request.asOf = Self.today
            request.timeZone = Self.timeZone
            if let view, view != .null { request.view = view }
        case "folder":
            operation = "/directory/create"
            request.title = text
        case "md":
            operation = "/file/create"
            request.name = text.lowercased().hasSuffix(".md") ? text : text + ".md"
            request.body = ""
        case "file":
            operation = "/file/create"
            request.name = text
            request.body = ""
        case "query":
            operation = "/query/create"
            request.title = text
        default:
            operation = "/file/create-many"
            request.texts = lines ?? [text]
        }
        let data = try await transport.call(operation, body: JSONEncoder().encode(request))
        if operation == "/file/create-many" {
            guard let last = try JSONDecoder().decode(CreatedMany.self, from: data).items.last else { throw OriError(message: "Nothing was created") }
            return last.path
        }
        return try JSONDecoder().decode(Created.self, from: data).path
    }

    func createSymlink(parent: String, target: String, relativeTo: String?, position: String) async throws -> String {
        let request = CreateRequest(parentPath: parent, targetPath: target, relativeTo: relativeTo, position: position)
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/symlink/create", body: JSONEncoder().encode(request))).path
    }

    func createProviderLink(parent: String, title: String, uri: String, relativeTo: String?, position: String) async throws -> String {
        let request = CreateRequest(parentPath: parent, name: "\(title).uri", body: "\(uri)\n", relativeTo: relativeTo, position: position)
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/file/create", body: JSONEncoder().encode(request))).path
    }

    func createDatabase(parent: String, name: String) async throws -> String {
        let data = try await transport.call("/database/create", body: JSONEncoder().encode(DatabaseRequest(parentPath: parent, name: name)))
        return try JSONDecoder().decode(Created.self, from: data).path
    }

    /// Quick note (NEW-10): an empty Markdown note named for now at the end of the notes destination.
    func createQuickNote(parent: String, name: String = OriAPI.quickNoteName(), body: String = "") async throws -> String {
        let request = CreateRequest(parentPath: parent, name: name, body: body, position: "end")
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/file/create", body: JSONEncoder().encode(request))).path
    }

    static func quickNoteName(_ date: Date = Date()) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd-HH-mm-ssZ"
        return f.string(from: date) + ".md"
    }
}

// MARK: Views

/// The `+` (NEW-05): a tap starts a text draft at the top of the page, press and hold picks the type first. From Home a tap makes a quick note (NEW-10), since Home has no list to draft in, and the menu's types open the default destination first.
struct NewItemButton: View {
    var fromHome = false
    @Environment(\.pagePath) private var page
    @Environment(\.draftPlacement) private var placement
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @ObservedObject private var composer = OriComposer.shared
    @State private var naming = false
    @State private var name = ""

    var body: some View {
        Menu {
            Section {
                ForEach(DraftKind.allCases) { kind in
                    Button { start(kind) } label: { Label(kind.label, systemImage: kind.symbol) }
                }
            }
            Section {
                Button { start(.text, linking: .item) } label: { Label("Link to Item…", systemImage: "link") }
                Button { start(.text, linking: .linked) } label: { Label("Link from…", systemImage: "link.badge.plus") }
                Button { name = ""; naming = true } label: { Label("New Database…", systemImage: "cylinder.split.1x2") }
            }
        } label: {
            Label("New Item", systemImage: "plus")
                .frame(width: 50, height: 50)
                .contentShape(.circle)
        } primaryAction: {
            if fromHome { Task { await nav.openQuickNote(store: store) } } else { start(nil) }
        }
        .accessibilityIdentifier("new-item")
        .alert("New Database", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Cancel", role: .cancel) {}
            Button("Create") { createDatabase() }
        }
    }

    private func destination(_ kind: DraftKind?) async -> DraftPlacement {
        guard fromHome else { return placement ?? DraftPlacement(page: page) }
        let settings = try? await store.api.settings()
        let parent = (kind == .todo ? settings?.todoParent : kind == .query ? settings?.viewParent : settings?.defaultParent) ?? ""
        nav.openPage(parent)
        await store.load(parent)
        return DraftPlacement(page: parent)
    }

    private func start(_ kind: DraftKind?, linking: OriTyping.Choice? = nil) {
        Task {
            let target = await destination(kind)
            composer.start(kind ?? store.defaultDraftKind(target.page), in: target, store: store)
            if let linking { composer.link(linking) }
        }
    }

    private func createDatabase() {
        guard let name = name.trimmed else { return }
        Task {
            do {
                let parent = await destination(nil).page
                let path = try await store.api.createDatabase(parent: parent, name: name)
                await store.load(parent)
                nav.path.append(OriRoute.file(path))
            } catch where !error.isCancellation {
                store.banner = "Could not create \(name): \(error.localizedDescription)"
            } catch {}
        }
    }
}

extension OriStore {
    /// A query whose `type:` predicate names todos or folders starts its drafts as one (NEW-04, QRY-13).
    func defaultDraftKind(_ page: String) -> DraftKind {
        let answer = source.creation(RowPage(path: page, zoom: nil), data: rowData(), ["kind": "default-type", "directoryPath": page])
        let type = answer.flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) } as? String
        return DraftKind(draftType: type ?? "text", text: "")
    }
}

private struct DraftPlacementKey: EnvironmentKey { static let defaultValue: DraftPlacement? = nil }

extension EnvironmentValues {
    /// Where `+` starts drafts when not at the top of the page, as inside a zoomed section.
    var draftPlacement: DraftPlacement? {
        get { self[DraftPlacementKey.self] }
        set { self[DraftPlacementKey.self] = newValue }
    }
}

extension OriRow {
    /// The path an entry has in its page's listing, for a row at the top level of the page.
    var entryPath: String? {
        guard depth == 0 else { return nil }
        switch kind {
        case .item(let item): return item.entryPath
        case .text(let item, _), .heading(let item, _, _, _): return item.path
        default: return nil
        }
    }
}

/// A draft row (`placement:draft`, ORI-217), drawn from its node as the row it becomes: its glyph or leading disclosure, and the
/// field in its label's place while it is the open draft, else its label, saving or failed with Retry.
struct DraftRowView: View {
    let row: OriRow
    let node: ScreenNode
    @ObservedObject private var composer = OriComposer.shared

    var body: some View {
        let line = node.arrangement
        let heading = line.label?.level.map { $0 <= 1 ? Font.title2.bold() : Font.title3.bold() }
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            ForEach(Array(line.leading.enumerated()), id: \.offset) { DraftPart(part: $1, row: row).frame(width: 28).onFirstLine() }
            if let draft = composer.draft, draft.id == row.id {
                DraftField(draft: draft, font: heading, style: line.label?.level.map { $0 <= 1 ? .title2 : .title3 } ?? .body)
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    Text(line.label?.text ?? "").font(heading)
                    if let failure = node.children.first(where: { $0.part == "failure" }) {
                        Text(failure.label ?? "").font(.footnote).foregroundStyle(.red)
                    }
                }
                Spacer(minLength: 0)
            }
            ForEach(Array(line.trailing.enumerated()), id: \.offset) { DraftPart(part: $1, row: row).onFirstLine() }
            if node.variants["state"] == "failed" {
                Button("Retry") { composer.retry(row.id) }.font(.subheadline)
                Button("Discard", role: .destructive) { composer.discard(row.id) }.font(.subheadline)
            }
        }
        .padding(.top, heading == nil ? 0 : 10)
        .buttonStyle(.borderless)
    }
}

/// A part of a draft's node: the glyph the entry will have, a leading disclosure, or a heading's fold, none of them pressable yet.
private struct DraftPart: View {
    let part: ScreenNode
    let row: OriRow

    var body: some View {
        switch part.component {
        case .glyph where part.variants["type"] == "todo":
            let state = TodoState(rawValue: part.variants["state"] ?? "") ?? .ready
            TodoGlyph(state: state).frame(height: 32).accessibilityLabel(state.label).accessibilityIdentifier("glyph-\(row.node?.part(.label)?.text ?? "")")
        case .glyph: ItemKind(draftType: row.draftType).icon
        case .disclosure, .fold: Disclosure(open: part.component == .fold)
        default: EmptyView()
        }
    }
}

private struct DraftField: View {
    let draft: Draft
    let font: Font?
    let style: UIFont.TextStyle
    @ObservedObject private var composer = OriComposer.shared
    @ObservedObject private var typing = OriTyping.shared
    @State private var text: String
    @State private var selection: TextSelection?
    @FocusState private var focused: Bool

    init(draft: Draft, font: Font?, style: UIFont.TextStyle) {
        self.draft = draft
        self.font = font
        self.style = style
        _text = State(initialValue: draft.text)
    }

    private var kind: DraftKind { composer.draft?.kind ?? draft.kind }

    /// The type menu (NEW-05) while a text draft holds `/` and a filter.
    private func menu(_ text: String, _ selection: TextSelection?) -> [SlashOption]? {
        kind == .text ? SlashOption.menu(text, selection) : nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            TextField(kind.placeholder, text: $text, selection: $selection, axis: .vertical)
                .font(font)
                .emptyFieldBaseline(style)
                .focused($focused)
                .submitLabel(.next)
                // A hardware keyboard's Escape leaves the draft, as any exit does (EDT-04).
                .onKeyPress(.escape) { composer.finish(); return .handled }
                .accessibilityIdentifier("draft-field")
            if let options = menu(text, selection), !options.isEmpty {
                SlashMenu(options: options) { composer.choose($0) }
            }
        }
        .task { focused = true }
        .onChange(of: text) { old, now in
            if now.contains("\n"), let first = menu(old, nil)?.first {
                text = old
                composer.choose(first)
                return
            }
            let shown = composer.type(now)
            if shown != now {
                text = shown
                selection = TextSelection(insertionPoint: shown.endIndex)
            }
        }
        .onChange(of: composer.draft?.text) { _, now in
            if let now, now != text {
                text = now
                selection = TextSelection(insertionPoint: now.endIndex)
            }
        }
        .onChange(of: focused) { _, now in
            if now { Task { selection = TextSelection(insertionPoint: text.endIndex) } }
            if !now, composer.draft?.id == draft.id, typing.choosing == nil { composer.finish() }
        }
        .onChange(of: typing.linkRequests) { _, _ in
            guard focused else { return }
            typing.choose(.item) { pick in
                if case .item(let item) = pick { text.insertAtCaret("[[\(item.path)]]", &selection) }
                focused = true
            }
        }
    }
}

extension ItemKind {
    /// What a draft of `type` becomes, as its row shows it; a text draft only has a glyph in a flat layout, where it is a Markdown file (LAY-10).
    init(draftType: String) {
        switch draftType {
        case "todo": self = .todo
        case "folder", "query": self = .folder
        case "symlink", "provider-link": self = .link
        case "file": self = .file
        default: self = .markdown
        }
    }

    /// A row's type icon, for an entry without an emoji and a draft alike.
    @ViewBuilder var icon: some View {
        switch self {
        case .todo: TodoGlyph(state: .ready)
        case .folder: Image(systemName: "folder.fill").foregroundStyle(.tint)
        case .markdown: Image(systemName: "doc.text").foregroundStyle(.secondary)
        case .link: Image(systemName: "arrow.up.right.square").foregroundStyle(.tint)
        case .database: Image(systemName: "cylinder.split.1x2").foregroundStyle(.tint)
        case .file: Image(systemName: "doc").foregroundStyle(.secondary)
        }
    }
}

extension View {
    /// The bar above the keyboard while a draft on `page` has focus (NEW-05): the draft's type, Insert Item Link, Insert Line Break and Done; while a text item is edited in place, Insert Item Link and Done.
    func composerBar(page: String) -> some View { modifier(ComposerBarModifier(page: page)) }
}

private struct ComposerBarModifier: ViewModifier {
    let page: String
    @ObservedObject private var composer = OriComposer.shared
    @ObservedObject private var typing = OriTyping.shared

    private var drafting: Bool { composer.draft != nil && composer.page == page }

    func body(content: Content) -> some View {
        content
            .keyboardBar(visible: drafting || typing.editing == page) { bar }
            .scrollDismissesKeyboard(.interactively)
    }

    private var bar: some View {
        HStack(spacing: 20) {
            if drafting {
                Menu {
                    Section {
                        ForEach(DraftKind.allCases) { kind in
                            Button { composer.retype(kind) } label: { Label(kind.label, systemImage: kind.symbol) }
                        }
                    }
                    Section {
                        Button { composer.link(.item) } label: { Label("Link to Item…", systemImage: "link") }
                        Button { composer.link(.linked) } label: { Label("Link from…", systemImage: "link.badge.plus") }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: composer.draft.map { $0.kind.symbol } ?? "text.alignleft")
                        Text(composer.draft?.kind.label ?? "")
                    }
                }
                .accessibilityIdentifier("draft-type")
            }
            Button { typing.requestLink() } label: { Label("Insert Item Link", systemImage: "at").labelStyle(.iconOnly) }
            if drafting {
                Button { composer.insertLineBreak() } label: { Label("Insert Line Break", systemImage: "return").labelStyle(.iconOnly) }
            }
            Spacer()
            Button("Done") { if drafting { composer.finish() } else { hideKeyboard() } }.fontWeight(.semibold)
        }
        .font(.body)
    }
}


/// Backspace in an empty draft (BLK-05). A SwiftUI field never sees it, since there is no text to change, so the draft field's
/// `deleteBackward` is watched where UIKit handles it, for the software keyboard and a hardware one alike.
private enum DraftBackspace {
    static let install: Void = {
        for (type, original, watched) in [
            (UITextView.self, #selector(UITextView.deleteBackward), #selector(UITextView.watchedDeleteBackward)),
            (UITextField.self, #selector(UITextField.deleteBackward), #selector(UITextField.watchedDeleteBackward)),
        ] {
            guard let a = class_getInstanceMethod(type, original), let b = class_getInstanceMethod(type, watched) else { continue }
            method_exchangeImplementations(a, b)
        }
    }()

    static func deleted(in view: UIView, empty: Bool) {
        guard empty, view.accessibilityIdentifier == "draft-field" else { return }
        Task { @MainActor in OriComposer.shared.backspace() }
    }
}

private extension UITextView {
    @objc func watchedDeleteBackward() {
        DraftBackspace.deleted(in: self, empty: text.isEmpty)
        watchedDeleteBackward()
    }
}

private extension UITextField {
    @objc func watchedDeleteBackward() {
        DraftBackspace.deleted(in: self, empty: text?.isEmpty ?? true)
        watchedDeleteBackward()
    }
}
