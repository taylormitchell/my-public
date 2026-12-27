import SwiftUI

/// Edit Text on a heading or text item with no row to edit it in, a card or an opened section's title (EDT-04): the item's own source in an alert, saved to its file against the version that was read. Compose holds the edit (`edit`, `commit`, `saved`), so the row shows the new source from the frame the alert closes (ORI-217).
@MainActor
final class OriTextEditing: ObservableObject {
    static let shared = OriTextEditing()

    struct Target: Equatable {
        let page: String
        let key: String
        let path: String
        let original: String
    }

    @Published var target: Target?
    @Published var text = ""

    func begin(_ target: CommandTarget, store: OriStore) {
        let source = target.item.rawText ?? target.item.renderedText ?? ""
        begin(Target(page: target.page.path, key: target.id, path: target.item.path, original: source), text: source, store: store)
    }

    private func begin(_ target: Target, text: String, store: OriStore) {
        OriComposer.shared.edit(page: target.page, key: target.key, path: target.path, text: target.original, textItem: true, store: store)
        self.target = target
        self.text = text
    }

    /// `target` is taken when Save is pressed, since the alert clears it as it closes; a failed save opens the alert again.
    func save(_ target: Target?, store: OriStore) {
        guard let target else { return }
        let edited = text.trimmingCharacters(in: .newlines)
        guard OriComposer.shared.commit(target.key, text: edited) else { return }
        Task {
            if await Self.persist(target, edited, store: store) { return }
            begin(target, text: edited, store: store)
        }
    }

    /// Turn into heading and back: the source changes without an editor, and shows the new one while it saves.
    func replace(_ target: CommandTarget, with source: String, store: OriStore) async {
        let composer = OriComposer.shared
        let original = target.item.rawText ?? ""
        let edit = Target(page: target.page.path, key: target.id, path: target.item.path, original: original)
        composer.edit(page: edit.page, key: edit.key, path: edit.path, text: original, textItem: true, store: store)
        guard composer.commit(edit.key, text: source) else { return }
        if await Self.persist(edit, source, store: store) { return }
        composer.edit(page: edit.page, key: edit.key, path: edit.path, text: original, textItem: true, store: store)
        composer.cancel(edit.key)
    }

    /// Writes an item's edited source to its file against the version read, then tells compose how it went; false when the write failed.
    static func persist(_ target: Target, _ edited: String, store: OriStore) async -> Bool {
        let composer = OriComposer.shared
        do {
            let source = try await store.api.readSource(target.path)
            let trailing = (source.content ?? "").hasSuffix("\n") ? "\n" : ""
            try await store.api.writeFile(target.path, content: edited + trailing, expectedHash: source.contentHash)
            await store.refresh()
            composer.saved(target.key, page: target.page)
            return true
        } catch where !error.isCancellation {
            store.banner = "Could not save the text: \(error.localizedDescription)"
        } catch {}
        composer.editFailed(target.key, error: store.banner ?? "Could not save the text")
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
            Button("Cancel", role: .cancel) { if let target = editing.target { OriComposer.shared.cancel(target.key) } }
            Button("Save") { editing.save(editing.target, store: store) }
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
        case item, linked
        var id: String { rawValue }
    }

    enum Pick {
        case item(OriItem)
        case linked(OriLinkResult)
    }

    /// The page whose text item is edited in place.
    @Published var editing: String?
    struct Edit: Equatable {
        let page: String
        let row: String
    }

    /// The row Edit was chosen for, until it takes it: list rows edit in place (ORI-246).
    @Published private(set) var edit: Edit?
    /// Insert item link on the bar: the focused field opens the item chooser.
    @Published private(set) var linkRequests = 0
    @Published private(set) var choosing: Choice?
    private var picked: ((Pick?) -> Void)?

    func requestLink() { linkRequests += 1 }

    func requestEdit(_ row: String, page: String) { edit = Edit(page: page, row: row) }

    func takeEdit(_ row: String, page: String) -> Bool {
        guard edit == Edit(page: page, row: row) else { return false }
        edit = nil
        return true
    }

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
            case .linked: NavigationStack { LinkChooser { typing.chosen(.linked($0)) } }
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
        case "provider-link": "terminal"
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

/// A text item edited in place (EDT-04): Edit in its long-press actions turns the row into a multi-line field holding the item's source, and a tap opens it, a text as its file and a heading as its section (ORI-246); Return at its end, leaving the field or the keyboard bar's Done saves, and the row shows the saved text from the frame the field closes (compose's edit, ORI-217); a failed save opens the field again. On a blank text, `/` opens the type menu (NEW-05): Text or Heading edit the same text, another type gives the row to a compose draft that replaces it through `/file/replace-blank` when it commits with a name, one Undo step; leaving it empty keeps the blank text.
struct InlineTextRow: View {
    let item: OriItem
    let node: ScreenNode
    let key: DisclosureKey
    let depth: Int
    let rowTarget: CommandTarget?
    /// Whether a heading's section shows.
    var open = true
    @Environment(\.pagePath) private var page
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @ObservedObject private var typing = OriTyping.shared
    @State private var target: OriTextEditing.Target?
    @State private var text = ""
    @State private var selection: TextSelection?
    @FocusState private var focused: Bool
    @ObservedObject private var composer = OriComposer.shared
    @EnvironmentObject private var presenter: OriPresenter
    private var rowKey: String { node.key ?? item.path }
    private var press: RowPress { RowPress(store: store, nav: nav) }

    var body: some View {
        let level = node.arrangement.label?.level
        let shown = node.label(or: (level == nil ? item.renderedText : item.headingText) ?? "")
        let font: Font = level.map { $0 <= 1 ? .title2.bold() : .title3.bold() } ?? .body
        Group {
            if let target {
                let menu = target.original.trimmed == nil ? SlashOption.menu(text, selection) : nil
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 12) {
                        TextField("Text", text: $text, selection: $selection, axis: .vertical)
                            .font(font)
                            .focused($focused)
                            .onAppear { focused = true }
                            .accessibilityIdentifier("text-editor")
                    }
                    if let menu, !menu.isEmpty { SlashMenu(options: menu, choose: choose) }
                }
                .onChange(of: text) { old, new in
                    guard new.hasSuffix("\n") else { return }
                    if let first = SlashOption.menu(old, nil)?.first, target.original.trimmed == nil {
                        text = old
                        choose(first)
                    } else {
                        commit(returned: true)
                    }
                }
                .onChange(of: typing.linkRequests) { _, _ in
                    guard focused else { return }
                    typing.choose(.item) { pick in
                        if case .item(let item) = pick { text.insertAtCaret("[[\(item.path)]]", &selection) }
                        focused = true
                    }
                }
            } else {
                HStack(alignment: .firstTextBaseline) {
                    Text(shown.isEmpty ? " " : shown)
                        .font(font)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel(shown.isEmpty ? "Blank text item" : shown)
                        .accessibilityHint(level == nil ? "Opens it" : "Opens its section")
                        .accessibilityAddTraits(level == nil ? [] : [.isButton, .isHeader])
                        .onAppear { resume() }
                        .onChange(of: composer.resume) { _, _ in resume() }
                    if let fold = node.part(.fold) {
                        DisclosureButton(open: open, label: shown) { press.run(fold.action, item: item, key: key) }.onFirstLine()
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture { press.run(node.action, item: item, key: key, page: rowTarget?.hostPath ?? page) }
            }
        }
        .padding(.top, level == nil ? 0 : 10)
        .onChange(of: typing.edit) { _, _ in
            if target == nil, let rowTarget, typing.takeEdit(rowTarget.id, page: page) { begin() }
        }
        // On the row, not the field, so a field that goes away with its focus, as a replacement's does, is not seen losing it when the next one opens.
        .onChange(of: focused) { _, now in
            guard target != nil else { return }
            guard now else { if typing.choosing == nil { commit() }; return }
            typing.editing = page
            // UIKit places the caret as the field takes focus; it starts at the end.
            Task { selection = TextSelection(insertionPoint: text.endIndex) }
        }
    }

    /// A staged replacement given up (NEW-05) goes back to editing the blank text it would have replaced.
    private func resume() {
        guard composer.resume == rowKey else { return }
        composer.resumed(rowKey)
        begin()
    }

    private func begin(_ text: String? = nil) {
        let source = item.rawText ?? item.renderedText ?? ""
        target = OriTextEditing.Target(page: page, key: rowKey, path: item.path, original: source)
        self.text = text ?? source
        composer.edit(page: page, key: rowKey, path: item.path, text: source, textItem: true, store: store)
    }

    private func choose(_ option: SlashOption) {
        if ["symlink", "provider-link"].contains(option.creates) || (option.kind != .text && option.kind != .heading) { return replace(with: option) }
        text = option.text
        selection = TextSelection(insertionPoint: option.text.endIndex)
    }

    private func replace(with option: SlashOption) {
        target = nil
        if typing.editing == page { typing.editing = nil }
        composer.cancel(rowKey)
        composer.replace(item, row: rowKey, depth: depth, with: option, page: page, store: store)
    }

    /// Return also starts a text draft below, as Reminders does; one left empty stays a blank text (ORI-229).
    private func commit(returned: Bool = false) {
        guard let target else { return }
        self.target = nil
        if typing.editing == page { typing.editing = nil }
        let edited = text.trimmingCharacters(in: .newlines)
        if returned, edited.trimmed != nil, let row = rowTarget { CommandRunner(store: store, nav: nav, presenter: presenter).insert("item.insert-below", [row]) {} }
        guard composer.commit(rowKey, text: edited) else { return }
        Task {
            if await OriTextEditing.persist(target, edited, store: store) { return }
            begin(edited)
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
        let uri: String?
        let asOf: String
        let timeZone: String
        let view: JSONValue?
    }

    /// Replaces a blank text item with what its type menu chose, against the version read now (NEW-05).
    func replaceBlank(_ path: String, directory: String, choice: [String: String], view: JSONValue?) async throws -> String {
        guard let version = try await readSource(path).contentHash, let type = choice["type"] else { throw OriError(message: "Could not verify /\(path)") }
        let request = ReplaceBlankRequest(path: path, baseVersion: version, directoryPath: directory, type: type, title: choice["title"], name: choice["name"], targetPath: choice["targetPath"], uri: choice["uri"], asOf: Self.today, timeZone: Self.timeZone, view: view == .null ? nil : view)
        struct Replaced: Decodable { let path: String }
        return try JSONDecoder().decode(Replaced.self, from: try await transport.call("/file/replace-blank", body: JSONEncoder().encode(request))).path
    }
}
