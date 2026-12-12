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

/// Where the first draft of a composing session goes: the top of the page, or inside a zoomed section directly under its heading.
struct DraftPlacement: Equatable {
    var page: String
    var relativeTo: String?
    /// Insert above starts the draft over `relativeTo` instead of under it.
    var above = false

    var position: String { relativeTo == nil ? "top" : above ? "above" : "below" }
}

struct Draft: Identifiable, Equatable {
    let id = UUID()
    var kind: DraftKind
    var text: String
    /// A continuation Return started in which nothing has been typed: empty, it leaves nothing (EDT-06).
    var untouched = false
}

/// A submitted draft waiting for its entry to exist (ASY-01, EDT-09). A failed one holds back the ones after it until Retry.
struct PendingCreation: Identifiable {
    enum State: Equatable { case waiting, saving, failed(String) }

    let id = UUID()
    let kind: DraftKind
    let text: String
    var state: State = .waiting
    /// The entry its create made, once it answered: the row gives way to it in the build that first lists it (EDT-09).
    var created: String?
}

/// The page's inline composition: the draft being typed, drafts already submitted, and the entry the next one goes under. Return submits and opens the next draft below it.
@MainActor
final class OriComposer: ObservableObject {
    static let shared = OriComposer()

    @Published private(set) var draft: Draft?
    @Published private(set) var pending: [PendingCreation] = []
    /// The last entry this session created: the block of pending rows and draft sits under it.
    @Published private(set) var anchor: String?
    @Published private(set) var placement = DraftPlacement(page: "")

    private var store: OriStore?
    private var running = false
    private var allowBreak = false

    var page: String? { draft != nil || !pending.isEmpty ? placement.page : nil }

    /// The pending rows and the draft as `ori-view`'s `place` takes them, on `page` whose top level shows the entries
    /// `shown`: the first under the entry the session last created, else where it started (over the entry for Insert
    /// above, under it for a section's heading or Insert below), else at the top; each after it under the one before.
    func placed(on page: String, shown: Set<String>) -> [[String: Any]] {
        guard self.page == page else { return [] }
        let before = anchor == nil && placement.above
        let at = anchor ?? placement.relativeTo
        var next: [String: Any] = at.map { shown.contains($0) } == true ? ["directoryPath": page, "relativeTo": at!, "position": before ? "above" : "below"] : ["directoryPath": page, "position": "top"]
        var placed: [[String: Any]] = []
        for row in pending {
            var entry: [String: Any] = ["id": row.id.uuidString, "anchor": next, "depth": 0]
            entry["created"] = row.created
            placed.append(entry)
            next = ["directoryPath": page, "pending": row.id.uuidString, "position": "below"]
        }
        if let draft { placed.append(["id": draft.id.uuidString, "anchor": next, "depth": 0]) }
        return placed
    }

    func start(_ kind: DraftKind, in placement: DraftPlacement, store: OriStore) {
        finish()
        if self.placement != placement || pending.isEmpty { anchor = nil }
        self.store = store
        self.placement = placement
        draft = Draft(kind: kind, text: kind.startText)
    }

    /// The draft as `ori-view`'s draft rules take it.
    private func shared(_ draft: Draft) -> [String: Any] {
        ["id": draft.id.uuidString, "anchor": ["directoryPath": placement.page, "position": "end"], "depth": 0, "type": draft.kind.draftType, "text": draft.text, "untouched": draft.untouched]
    }

    private let policy: [String: Any] = ["flat": false]

    /// Takes what the field now holds and returns what it should hold: a typed `[] ` or `> ` turns a text draft into a todo or folder and is dropped from the text, a typed heading marker or bullet turns a todo, folder or query draft into text (NEW-06), and Return submits it.
    @discardableResult
    func type(_ text: String) -> String {
        guard var draft else { return text }
        if text.contains("\n"), !allowBreak {
            draft.text = text.replacingOccurrences(of: "\n", with: "")
            self.draft = draft
            submit()
            return ""
        }
        allowBreak = false
        draft.untouched = false
        var before = draft
        before.text = ""
        if draft.kind != .heading, let typed = RowSource.draft(["event": "type", "draft": shared(before), "text": text]) as? [String: Any], let type = typed["type"] as? String, type != draft.kind.draftType {
            draft.text = typed["text"] as? String ?? ""
            draft.kind = DraftKind(draftType: type, text: draft.text)
        } else {
            draft.text = text
        }
        self.draft = draft
        return draft.text
    }

    func retype(_ kind: DraftKind) {
        guard var draft else { return }
        let turned = kind == .heading || draft.kind == .heading ? RowSource.draft(["event": "turn-into", "text": draft.text, "heading": kind == .heading]) as? String : nil
        draft = Draft(kind: kind, text: turned ?? draft.text)
        self.draft = draft
    }

    /// A type menu entry (NEW-05): the draft becomes its type with its starting text, or a link to an item or session made where the draft is.
    func choose(_ option: SlashOption) {
        guard var draft else { return }
        switch option.creates {
        case "symlink", "session-link":
            draft.text = ""
            self.draft = draft
            link(option.creates == "symlink" ? .item : .session)
        default:
            draft.kind = option.kind
            draft.text = option.text
            self.draft = draft
        }
    }

    /// Link to item and Link to session (LNK-04): the chooser, then the link where the draft is; the draft itself ends.
    func link(_ choice: OriTyping.Choice) {
        OriTyping.shared.choose(choice) { [self] pick in
            finish()
            switch pick {
            case .item(let item): Task { await link(to: item) }
            case .session(let session): Task { await link(to: session) }
            case nil: break
            }
        }
    }

    func insertLineBreak() {
        guard var draft else { return }
        allowBreak = true
        draft.text += "\n"
        self.draft = draft
    }

    /// Return (BLK-03, NEW-04, EDT-06): queues the draft and opens its continuation below it, a list item's with its bullet. Return on an empty line ends composing, as leaving does (PA-08); one that still needs a name or title stays open.
    func submit() {
        guard let draft else { return }
        guard draft.text.trimmed != nil else { return finish() }
        guard let step = RowSource.draft(["event": "enter", "draft": shared(draft), "caret": draft.text.utf16.count, "policy": policy, "nextId": UUID().uuidString]) as? [String: Any] else { return }
        guard step["kind"] as? String == "submit" else {
            if let message = step["message"] as? String { store?.banner = message }
            return
        }
        queue(draft, step)
        let next = step["next"] as? [String: Any]
        let text = next?["text"] as? String ?? ""
        self.draft = Draft(kind: DraftKind(draftType: next?["type"] as? String ?? "text", text: text), text: text, untouched: next?["untouched"] as? Bool ?? false)
        run()
    }

    /// Leaving the field by any route (EDT-04) ends the draft as `ori-view`'s `exit` rule says (EDT-06): an empty one stays as a blank text.
    func finish() {
        guard let draft else { return }
        self.draft = nil
        guard let step = RowSource.draft(["event": "exit", "draft": shared(draft), "how": "leave", "policy": policy]) as? [String: Any], step["kind"] as? String == "submit" else { return }
        queue(draft, step)
        run()
    }

    private func queue(_ draft: Draft, _ step: [String: Any]) {
        let text = (step["submit"] as? [String: Any])?["text"] as? String ?? draft.text
        pending.append(PendingCreation(kind: draft.kind, text: text.trimmingCharacters(in: .whitespacesAndNewlines)))
    }

    func retry(_ id: UUID) {
        guard let index = pending.firstIndex(where: { $0.id == id }) else { return }
        pending[index].state = .waiting
        run()
    }

    func discard(_ id: UUID) {
        pending.removeAll { $0.id == id }
        run()
    }

    /// Creates a link to an item the user picked, under the block.
    func link(to item: OriItem) async {
        guard let store else { return }
        let place = createPlacement
        do {
            let created = try await store.api.createSymlink(parent: place.page, target: item.resolved.path, relativeTo: place.relativeTo, position: place.position)
            await store.load(place.page)
            anchor = created
        } catch where !error.isCancellation {
            store.banner = "Could not link \(item.label): \(error.localizedDescription)"
        } catch {}
    }

    /// Creates a link to an agent session, a `.uri` file named for it, under the block.
    func link(to session: OriSessionSummary) async {
        guard let store else { return }
        let place = createPlacement
        do {
            let created = try await store.api.createSessionLink(parent: place.page, title: session.title, uri: session.uri, relativeTo: place.relativeTo, position: place.position)
            await store.load(place.page)
            anchor = created
        } catch where !error.isCancellation {
            store.banner = "Could not link \(session.title): \(error.localizedDescription)"
        } catch {}
    }

    private var createPlacement: (page: String, relativeTo: String?, position: String) {
        if let anchor { return (placement.page, anchor, "below") }
        return (placement.page, placement.relativeTo, placement.position)
    }

    private func run() {
        guard !running, let store else { return }
        running = true
        Task {
            defer { running = false }
            while let index = pending.firstIndex(where: { $0.state == .waiting }) {
                guard !pending[..<index].contains(where: { if case .failed = $0.state { true } else { false } }) else { return }
                pending[index].state = .saving
                let job = pending[index]
                let place = createPlacement
                do {
                    // A todo made on a query page or in a group gets the view's fields, and lands in the Todos destination (QRY-13, QRY-14).
                    let view = job.kind == .todo ? store.source.creation(RowPage(path: place.page, zoom: nil), data: store.rowData(), ["kind": "view", "directoryPath": place.page, "relativeTo": place.relativeTo ?? NSNull()]) : nil
                    let created = try await store.api.create(job.kind, text: job.text, parent: place.page, relativeTo: place.relativeTo, position: place.position, view: view.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) })
                    if let saved = pending.firstIndex(where: { $0.id == job.id }) { pending[saved].created = created }
                    await store.load(place.page)
                    anchor = created
                    pending.removeAll { $0.id == job.id }
                    if draft == nil, pending.isEmpty { anchor = nil }
                } catch where error.isCancellation {
                    pending[index].state = .waiting
                    return
                } catch {
                    if let failed = pending.firstIndex(where: { $0.id == job.id }) { pending[failed].state = .failed(error.localizedDescription) }
                    return
                }
            }
        }
    }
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

    /// Creates what a draft became and returns its path, at the placement the draft's session reached.
    func create(_ kind: DraftKind, text: String, parent: String, relativeTo: String?, position: String, view: JSONValue? = nil) async throws -> String {
        var request = CreateRequest(parentPath: parent, relativeTo: relativeTo, position: position)
        let operation: String
        switch kind {
        case .text, .heading:
            operation = "/file/create-many"
            request.texts = [text]
        case .todo:
            operation = "/todo/create"
            request.title = text
            request.asOf = Self.today
            request.timeZone = Self.timeZone
            if let view, view != .null { request.view = view }
        case .folder:
            operation = "/directory/create"
            request.title = text
        case .markdown:
            operation = "/file/create"
            request.name = text.lowercased().hasSuffix(".md") ? text : text + ".md"
            request.body = ""
        case .file:
            operation = "/file/create"
            request.name = text
            request.body = ""
        case .query:
            operation = "/query/create"
            request.title = text
        }
        let data = try await transport.call(operation, body: JSONEncoder().encode(request))
        if kind == .text || kind == .heading {
            guard let first = try JSONDecoder().decode(CreatedMany.self, from: data).items.first else { throw OriError(message: "Nothing was created") }
            return first.path
        }
        return try JSONDecoder().decode(Created.self, from: data).path
    }

    func createSymlink(parent: String, target: String, relativeTo: String?, position: String) async throws -> String {
        let request = CreateRequest(parentPath: parent, targetPath: target, relativeTo: relativeTo, position: position)
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/symlink/create", body: JSONEncoder().encode(request))).path
    }

    func createSessionLink(parent: String, title: String, uri: String, relativeTo: String?, position: String) async throws -> String {
        let request = CreateRequest(parentPath: parent, name: "\(title).uri", body: "\(uri)\n", relativeTo: relativeTo, position: position)
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/file/create", body: JSONEncoder().encode(request))).path
    }

    func createDatabase(parent: String, name: String) async throws -> String {
        let data = try await transport.call("/database/create", body: JSONEncoder().encode(DatabaseRequest(parentPath: parent, name: name)))
        return try JSONDecoder().decode(Created.self, from: data).path
    }

    /// Quick note (NEW-10): an empty Markdown note named for now at the end of the notes destination.
    func createQuickNote(parent: String) async throws -> String {
        let name = Self.quickNoteName()
        let request = CreateRequest(parentPath: parent, name: name, body: "", position: "end")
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

/// The `+` (NEW-02, NEW-05, NEW-06): a tap starts a text draft at the top of the page, press and hold picks the type first. From Home a tap makes a quick note (NEW-10), since Home has no list to draft in, and the menu's types open the default destination first (WSP-03).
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
                Button { start(.text, linking: .session) } label: { Label("Link to Session…", systemImage: "terminal") }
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

/// A row `place` put among the page's rows: the draft being typed or one of the pending rows, by id.
struct ComposerRow: View {
    let id: String
    @ObservedObject private var composer = OriComposer.shared

    var body: some View {
        if let draft = composer.draft, draft.id.uuidString == id {
            DraftRow(draft: draft)
        } else if let pending = composer.pending.first(where: { $0.id.uuidString == id }) {
            PendingRow(pending: pending)
        }
    }
}

private struct DraftRow: View {
    let draft: Draft
    @ObservedObject private var composer = OriComposer.shared
    @ObservedObject private var typing = OriTyping.shared
    @State private var text: String
    @State private var selection: TextSelection?
    @FocusState private var focused: Bool

    init(draft: Draft) {
        self.draft = draft
        _text = State(initialValue: draft.text)
    }

    private var kind: DraftKind { composer.draft?.kind ?? draft.kind }

    /// The type menu (NEW-05) while a text draft holds `/` and a filter.
    private func menu(_ text: String, _ selection: TextSelection?) -> [SlashOption]? {
        kind == .text ? SlashOption.menu(text, selection) : nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 12) {
                DraftGlyph(kind: kind).frame(width: 28)
                TextField(kind.placeholder, text: $text, selection: $selection, axis: .vertical)
                    .focused($focused)
                    .submitLabel(.next)
                    // A hardware keyboard's Escape leaves the draft, as any exit does (EDT-04).
                    .onKeyPress(.escape) { composer.finish(); return .handled }
                    .accessibilityIdentifier("draft-field")
            }
            if let options = menu(text, selection), !options.isEmpty {
                SlashMenu(options: options) { composer.choose($0) }
            }
        }
        .frame(minHeight: 32)
        .pageRow()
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

struct DraftGlyph: View {
    let kind: DraftKind

    var body: some View {
        switch kind {
        case .todo: TodoGlyph(state: .ready)
        case .text: Color.clear
        case .heading: Image(systemName: "number").foregroundStyle(.secondary)
        case .folder: Image(systemName: "folder.fill").foregroundStyle(.tint)
        case .markdown: Image(systemName: "doc.text").foregroundStyle(.secondary)
        case .file: Image(systemName: "doc").foregroundStyle(.secondary)
        case .query: Image(systemName: "magnifyingglass").foregroundStyle(.tint)
        }
    }
}

private struct PendingRow: View {
    let pending: PendingCreation
    @ObservedObject private var composer = OriComposer.shared

    var body: some View {
        HStack(spacing: 12) {
            Group {
                if case .failed = pending.state { Image(systemName: "exclamationmark.triangle").foregroundStyle(.orange) } else { DraftGlyph(kind: pending.kind) }
            }
            .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(pending.kind == .heading ? String(pending.text.drop { $0 == "#" || $0 == " " }) : pending.text).lineLimit(2)
                if case .failed(let message) = pending.state { Text(message).font(.footnote).foregroundStyle(.red).lineLimit(2) }
            }
            Spacer()
            if case .failed = pending.state {
                Button("Retry") { composer.retry(pending.id) }.font(.subheadline)
                Button("Discard", role: .destructive) { composer.discard(pending.id) }.font(.subheadline)
            }
        }
        .buttonStyle(.borderless)
        .frame(minHeight: 32)
        .pageRow()
        .accessibilityIdentifier("pending-row")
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
                        Button { composer.link(.session) } label: { Label("Link to Session…", systemImage: "terminal") }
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
