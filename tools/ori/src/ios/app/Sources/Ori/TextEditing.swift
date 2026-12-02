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

    /// Writes an item's edited source to its file against the version read, when it changed.
    static func write(_ target: Target, _ text: String, store: OriStore) async {
        let edited = text.trimmingCharacters(in: .newlines)
        guard edited != target.original else { return }
        do {
            let source = try await store.api.readSource(target.path)
            let trailing = (source.content ?? "").hasSuffix("\n") ? "\n" : ""
            try await store.api.writeFile(target.path, content: edited + trailing, expectedHash: source.contentHash)
            await store.refresh()
        } catch where !error.isCancellation {
            store.banner = "Could not save the text: \(error.localizedDescription)"
        } catch {}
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

/// A text item edited in place (EDT-04): a tap turns the row into a multi-line field holding the item's source; Return at its end or leaving the field saves, and the keyboard's Done too. Edit Text in the row's menu stays.
struct InlineTextRow: View {
    let item: OriItem
    @EnvironmentObject private var store: OriStore
    @State private var target: OriTextEditing.Target?
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        let shown = item.renderedText ?? ""
        if target != nil {
            TextField("Text", text: $text, axis: .vertical)
                .focused($focused)
                .onAppear { focused = true }
                .onChange(of: text) { _, new in if new.hasSuffix("\n") { commit() } }
                .onChange(of: focused) { _, now in if !now { commit() } }
                .accessibilityIdentifier("text-editor")
        } else {
            Text(shown.isEmpty ? " " : shown)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { begin() }
                .accessibilityLabel(shown.isEmpty ? "Blank text item" : shown)
                .accessibilityHint("Edits the text")
        }
    }

    private func begin() {
        let source = item.rawText ?? item.renderedText ?? ""
        target = OriTextEditing.Target(path: item.path, original: source)
        text = source
    }

    private func commit() {
        guard let target else { return }
        self.target = nil
        let text = text
        Task { await OriTextEditing.write(target, text, store: store) }
    }
}
