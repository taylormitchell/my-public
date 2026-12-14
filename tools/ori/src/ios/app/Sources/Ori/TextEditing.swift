import SwiftUI

/// Edit Text on a heading or text item (EDT-04): the item's own source in an alert, saved to its file against the version that was read.
@MainActor
final class OriTextEditing: ObservableObject {
    static let shared = OriTextEditing()

    struct Target: Equatable {
        let path: String
        let original: String
    }

    @Published var target: Target?
    @Published var text = ""

    func begin(_ item: OriItem) {
        let source = item.rawText ?? item.renderedText ?? ""
        target = Target(path: item.path, original: source)
        text = source
    }

    /// `target` is taken when Save is pressed, since the alert clears it as it closes.
    func save(_ target: Target?, store: OriStore) async {
        guard let target else { return }
        await Self.write(target, text, store: store)
    }

    /// Writes an item's edited source to its file against the version read, when it changed; false when the write failed.
    @discardableResult
    static func write(_ target: Target, _ text: String, store: OriStore) async -> Bool {
        let edited = text.trimmingCharacters(in: .newlines)
        guard edited != target.original else { return true }
        do {
            let source = try await store.api.readSource(target.path)
            let trailing = (source.content ?? "").hasSuffix("\n") ? "\n" : ""
            try await store.api.writeFile(target.path, content: edited + trailing, expectedHash: source.contentHash)
            await store.refresh()
            return true
        } catch where !error.isCancellation {
            store.banner = "Could not save the text: \(error.localizedDescription)"
        } catch {}
        return false
    }
}

extension View {
    /// The alert Edit Text opens; attach it to the pages that list text.
    func textEditAlert() -> some View { modifier(TextEditAlert()) }
}

private struct TextEditAlert: ViewModifier {
    @ObservedObject private var editing = OriTextEditing.shared
    @EnvironmentObject private var store: OriStore

    func body(content: Content) -> some View {
        content.alert("Edit Text", isPresented: Binding(get: { editing.target != nil }, set: { if !$0 { editing.target = nil } })) {
            TextField("Text", text: $editing.text)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let target = editing.target
                Task { await editing.save(target, store: store) }
            }
        }
    }
}

extension OriStore {
    /// The entry a new item goes under to land at the end of a heading's section: its last entry, or the heading itself when the section is empty.
    func sectionEnd(page: String, heading: String) -> String {
        guard let level = listings[page]?.byPath[heading]?.headingLevel else { return heading }
        return rows(page, zoom: (heading, level)).compactMap(\.entryPath).last ?? heading
    }
}

/// The field typed in on a page, a draft or a text item edited in place, for the page's keyboard bar and the choosers it opens.
@MainActor
final class OriTyping: ObservableObject {
    static let shared = OriTyping()

    enum Choice: String, Identifiable {
        case item, session
        var id: String { rawValue }
    }

    enum Pick {
        case item(OriItem)
        case session(OriSessionSummary)
    }

    /// The page whose text item is edited in place.
    @Published var editing: String?
    /// Insert item link on the bar: the focused field opens the item chooser.
    @Published private(set) var linkRequests = 0
    @Published private(set) var choosing: Choice?
    private var picked: ((Pick?) -> Void)?

    func requestLink() { linkRequests += 1 }

    /// Opens a chooser; `then` gets what was picked, or nil when it was dismissed. The field that opened it keeps its edit meanwhile.
    func choose(_ choice: Choice, then: @escaping (Pick?) -> Void) {
        picked = then
        choosing = choice
    }

    func chosen(_ pick: Pick?) {
        let done = picked
        picked = nil
        choosing = nil
        done?(pick)
    }
}

extension View {
    /// The item and session choosers the page's fields open (`OriTyping.choose`).
    func linkChooser() -> some View { modifier(LinkChooserModifier()) }
}

private struct LinkChooserModifier: ViewModifier {
    @ObservedObject private var typing = OriTyping.shared

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { typing.choosing }, set: { if $0 == nil { typing.chosen(nil) } })) { choice in
            switch choice {
            case .item: OriItemChooser(title: "Link to Item") { typing.chosen(.item($0)) }
            case .session: NavigationStack { SessionChooser { typing.chosen(.session($0)) } }
            }
        }
    }
}

extension String {
    /// The text before and after the caret; the caret is at the end when the field reports none.
    func split(at selection: TextSelection?) -> (before: String, after: String) {
        guard case .selection(let range)? = selection?.indices, range.upperBound <= endIndex, range.lowerBound >= startIndex else { return (self, "") }
        return (String(self[..<range.lowerBound]), String(self[range.upperBound...]))
    }

    /// Puts `text` in place of the selection, or at the end, and the caret after it.
    mutating func insertAtCaret(_ text: String, _ selection: inout TextSelection?) {
        let (before, after) = split(at: selection)
        self = before + text + after
        selection = TextSelection(insertionPoint: index(startIndex, offsetBy: before.count + text.count))
    }
}

/// One entry of the type menu (NEW-05) as `ori-view`'s `slash` answers it: a draft type and its starting text, or a link to make.
struct SlashOption: Identifiable {
    let id: String
    let label: String
    let hint: String
    let creates: String
    let type: String
    let text: String

    var kind: DraftKind { DraftKind(draftType: type, text: text) }

    var symbol: String {
        switch creates {
        case "symlink": "link"
        case "session-link": "terminal"
        default: kind.symbol
        }
    }

    /// The menu for a field holding `text` with the caret at `selection`, or nil when it does not apply: `/` and a filter
    /// without spaces before the caret and only whitespace after it (`slash-query`, ORI-180).
    static func menu(_ text: String, _ selection: TextSelection?) -> [SlashOption]? {
        let (before, after) = text.split(at: selection)
        guard let query = RowSource.draft(["event": "slash-query", "before": before, "after": after]) as? String else { return nil }
        let options = RowSource.draft(["event": "slash", "query": query]) as? [[String: Any]] ?? []
        return options.compactMap { option in
            guard let id = option["id"] as? String, let label = option["label"] as? String, let creates = option["creates"] as? String, let type = option["type"] as? String else { return nil }
            return SlashOption(id: id, label: label, hint: option["hint"] as? String ?? "", creates: creates, type: type, text: option["text"] as? String ?? "")
        }
    }
}

/// The type menu under the row typed in; Return chooses the first entry.
struct SlashMenu: View {
    let options: [SlashOption]
    let choose: (SlashOption) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(options) { option in
                Button { choose(option) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: option.symbol).foregroundStyle(.secondary).frame(width: 28)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(option.label).foregroundStyle(.primary)
                            Text(option.hint).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("slash-\(option.label)")
            }
        }
    }
}

/// A text item edited in place (EDT-04): a tap turns the row into a multi-line field holding the item's source; Return at its end, leaving the field or the keyboard bar's Done saves, and the row shows the saved text from the frame the field closes (compose's edit, ORI-217); a failed save opens the field again. On a blank text, `/` opens the type menu (NEW-05): Text or Heading edit the same text, another type stages a replacement that `/file/replace-blank` makes when it commits with a name, one Undo step; leaving it empty keeps the blank text.
struct InlineTextRow: View {
    let item: OriItem
    let node: ScreenNode
    let key: DisclosureKey
    @Environment(\.pagePath) private var page
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @ObservedObject private var typing = OriTyping.shared
    @State private var target: OriTextEditing.Target?
    @State private var text = ""
    @State private var selection: TextSelection?
    @State private var replacing: DraftKind?
    @FocusState private var focused: Bool

    private var composer: OriComposer { .shared }
    private var rowKey: String { node.key ?? item.path }

    var body: some View {
        let shown = node.label(or: item.renderedText ?? "")
        if let target {
            let menu = target.original.trimmed == nil && replacing == nil ? SlashOption.menu(text, selection) : nil
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 12) {
                    if let replacing { ItemKind(draftType: replacing.draftType).icon.frame(width: 28) }
                    TextField(replacing?.placeholder ?? "Text", text: $text, selection: $selection, axis: .vertical)
                        .focused($focused)
                        .onAppear { focused = true }
                        .accessibilityIdentifier("text-editor")
                }
                if let menu, !menu.isEmpty { SlashMenu(options: menu, choose: choose) }
            }
            .onChange(of: text) { old, new in
                guard new.hasSuffix("\n") else { return }
                if let first = SlashOption.menu(old, nil)?.first, replacing == nil, target.original.trimmed == nil {
                    text = old
                    choose(first)
                } else {
                    commit()
                }
            }
            .onChange(of: focused) { _, now in
                guard now else { if typing.choosing == nil { commit() }; return }
                typing.editing = page
                // UIKit places the caret as the field takes focus; it starts at the end, as before the field reported it.
                Task { selection = TextSelection(insertionPoint: text.endIndex) }
            }
            .onChange(of: typing.linkRequests) { _, _ in
                guard focused else { return }
                typing.choose(.item) { pick in
                    if case .item(let item) = pick { text.insertAtCaret("[[\(item.path)]]", &selection) }
                    focused = true
                }
            }
        } else {
            HStack {
                Text(shown.isEmpty ? " " : shown)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture { RowPress(store: store, nav: nav).run(node.action, item: item, key: key, edit: { begin() }) }
                    .accessibilityLabel(shown.isEmpty ? "Blank text item" : shown)
                    .accessibilityHint("Edits the text")
                if let disclosure = node.part(.disclosure) {
                    let open = store.disclosure[key] == .expanded
                    Button { RowPress(store: store, nav: nav).run(disclosure.action, item: item, key: key) } label: { Disclosure(open: open).contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(open ? "Collapse \(item.label)" : "Expand \(item.label)")
                }
            }
        }
    }

    private func begin(_ text: String? = nil) {
        let source = item.rawText ?? item.renderedText ?? ""
        target = OriTextEditing.Target(path: item.path, original: source)
        self.text = text ?? source
        replacing = nil
        composer.edit(page: page, key: rowKey, path: item.path, text: source, textItem: true, store: store)
    }

    private func choose(_ option: SlashOption) {
        switch option.creates {
        case "symlink", "session-link":
            text = ""
            typing.choose(option.creates == "symlink" ? .item : .session) { pick in
                switch pick {
                case .item(let item): replace(["type": "symlink", "targetPath": item.resolved.path])
                case .session(let session): replace(["type": "session-link", "title": session.title, "sessionUri": session.uri])
                case nil: focused = true
                }
            }
        default:
            let kind = option.kind
            text = option.text
            selection = TextSelection(insertionPoint: option.text.endIndex)
            if kind != .text, kind != .heading { replacing = kind }
        }
    }

    private func commit() {
        guard let target else { return }
        self.target = nil
        if typing.editing == page { typing.editing = nil }
        let text = text
        if let kind = replacing {
            replacing = nil
            composer.cancel(rowKey)
            guard let name = text.trimmed else { return }
            replace(kind.replacement(name), target: target)
            return
        }
        let edited = text.trimmingCharacters(in: .newlines)
        guard composer.commit(rowKey, text: edited) else { return }
        let (key, page) = (rowKey, page)
        Task {
            if await OriTextEditing.write(target, edited, store: store) {
                composer.saved(key, page: page)
            } else {
                composer.editFailed(key, error: store.banner ?? "Could not save the text")
                begin(edited)
            }
        }
    }

    private func replace(_ choice: [String: String], target: OriTextEditing.Target? = nil) {
        guard let target = target ?? self.target else { return }
        self.target = nil
        composer.cancel(rowKey)
        if typing.editing == page { typing.editing = nil }
        let directory = (target.path as NSString).deletingLastPathComponent
        let view = choice["type"] == "todo" ? store.source.creation(RowPage(path: page, zoom: nil), data: store.rowData(), ["kind": "view", "directoryPath": page, "relativeTo": target.path]) : nil
        Task {
            do {
                try await store.api.replaceBlank(target.path, directory: directory, choice: choice, view: view.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) })
                await store.refresh()
            } catch where !error.isCancellation {
                store.banner = "Could not replace the text: \(error.localizedDescription)"
            } catch {}
        }
    }
}

extension DraftKind {
    /// What `/file/replace-blank` takes to make this type with the name typed.
    func replacement(_ name: String) -> [String: String] {
        switch self {
        case .todo, .query: ["type": draftType, "title": name]
        case .markdown: ["type": "md", "name": name.lowercased().hasSuffix(".md") ? name : name + ".md"]
        default: ["type": draftType, "name": name]
        }
    }
}

extension OriAPI {
    private struct ReplaceBlankRequest: Encodable {
        let path: String
        let baseVersion: String
        let directoryPath: String
        let type: String
        let title: String?
        let name: String?
        let targetPath: String?
        let sessionUri: String?
        let asOf: String
        let timeZone: String
        let view: JSONValue?
    }

    /// Replaces a blank text item with what its type menu chose, against the version read now (NEW-05).
    func replaceBlank(_ path: String, directory: String, choice: [String: String], view: JSONValue?) async throws {
        guard let version = try await readSource(path).contentHash, let type = choice["type"] else { throw OriError(message: "Could not verify /\(path)") }
        let request = ReplaceBlankRequest(path: path, baseVersion: version, directoryPath: directory, type: type, title: choice["title"], name: choice["name"], targetPath: choice["targetPath"], sessionUri: choice["sessionUri"], asOf: Self.today, timeZone: Self.timeZone, view: view == .null ? nil : view)
        _ = try await transport.call("/file/replace-blank", body: JSONEncoder().encode(request))
    }
}
