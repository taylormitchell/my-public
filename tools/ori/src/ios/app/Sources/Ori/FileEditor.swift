import SwiftUI

/// A text file's source and the hash the service gave it, which a save sends back so a file changed elsewhere is never overwritten silently (EDT-08).
struct OriFileSource: Decodable {
    let content: String?
    let contentHash: String?
}

extension OriAPI {
    private struct PathRequest: Encodable { let path: String }
    private struct WriteRequest: Encodable { let path: String; let content: String; let expectedHash: String?; let continues: Bool? }

    func readSource(_ path: String) async throws -> OriFileSource {
        try JSONDecoder().decode(OriFileSource.self, from: try await transport.call("/fs/read", body: JSONEncoder().encode(PathRequest(path: path))))
    }

    /// `continues` makes it one undo step with this iPhone's last save of the file.
    func writeFile(_ path: String, content: String, expectedHash: String?, continues: Bool = false) async throws {
        _ = try await transport.call("/fs/write", body: JSONEncoder().encode(WriteRequest(path: path, content: content, expectedHash: expectedHash, continues: continues ? true : nil)))
    }
}

/// The document editor of a text file's whole source (EDT-10, FIL-05): Markdown adds its shortcuts above the keyboard, and any other text (HTML, plain text) is edited as monospaced source. It saves by itself (`FileDraft`): a while after the last key, and at once when it is left or the app goes to the background. Done goes to the rendered file; a quick note has none, since it is left with Back.
struct FileEditor: View {
    let path: String
    var quickNote = false
    /// Done was tapped, with the text the file is about to hold.
    var onDone: (String) -> Void = { _ in }
    /// The save on leaving ended.
    var onSaved: () -> Void = {}

    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var workspace: Workspace
    @Environment(\.scenePhase) private var scenePhase
    @State private var draft: FileDraft?
    @State private var linking = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    private var markdown: Bool { OriFileKind.isMarkdown(path) }

    private var shortcutBar: some View {
        HStack(spacing: 22) {
            if markdown {
                Button { prefix("# ") } label: { Label("Heading", systemImage: "number") }
                Button { prefix("- ") } label: { Label("List", systemImage: "list.bullet") }
                Button { wrap("**") } label: { Label("Bold", systemImage: "bold") }
                Button { wrap("_") } label: { Label("Italic", systemImage: "italic") }
                Button { link() } label: { Label("Link", systemImage: "link") }
                Button { linking = true } label: { Label("Insert Item Link", systemImage: "at") }
            }
            Spacer()
            Button { focused = false } label: { Label("Hide Keyboard", systemImage: "keyboard.chevron.compact.down") }
        }
        .labelStyle(.iconOnly)
    }

    var body: some View {
        Group {
            if let draft {
                editor(draft).safeAreaInset(edge: .top, spacing: 0) { DraftNotice(draft: draft) }
            } else if let failure {
                ContentUnavailableView {
                    Label("Could Not Open", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure)
                } actions: {
                    Button("Retry") { Task { await load() } }.buttonStyle(.borderedProminent)
                }
            } else {
                ProgressView()
            }
        }
        .keyboardBar(visible: focused && draft != nil) { shortcutBar }
        .toolbar {
            if !quickNote {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { if let draft { onDone(draft.text) } }.fontWeight(.semibold).disabled(draft == nil)
                }
            }
        }
        .task { if draft == nil { await load() } }
        .onAppear { if quickNote { Task { try? await Task.sleep(for: .milliseconds(500)); focused = true } } }
        .onChange(of: store.refreshes) { Task { await draft?.follow() } }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { FileDraft.saveAll { await workspace.sync("background") } }
        }
        .onDisappear {
            guard let draft else { return }
            self.draft = nil
            Task { if await draft.close() { onSaved() } }
        }
        .sheet(isPresented: $linking) {
            OriItemChooser(title: "Link to Item") { item in
                linking = false
                insert("[\(item.label)](/\(item.resolved.path.replacingOccurrences(of: " ", with: "%20")))")
            }
        }
    }

    private func editor(_ draft: FileDraft) -> some View {
        @Bindable var draft = draft
        return TextEditor(text: $draft.text, selection: $draft.selection)
            .focused($focused)
            .font(markdown ? .body : .system(.callout, design: .monospaced))
            .padding(.horizontal, 14)
            .autocorrectionDisabled(!markdown)
            .textInputAutocapitalization(markdown ? .sentences : .never)
            .overlay(alignment: .topLeading) {
                if draft.text.isEmpty { Text("Start writing").foregroundStyle(.tertiary).padding(.horizontal, 19).padding(.top, 8).allowsHitTesting(false) }
            }
            .accessibilityIdentifier("file-editor")
    }

    private func load() async {
        do {
            draft = try await FileDraft.open(path, api: store.api)
            if !quickNote { focused = true }
        } catch where !error.isCancellation {
            failure = error.localizedDescription
        } catch {}
    }

    // MARK: Shortcuts

    private var source: String {
        get { draft?.text ?? "" }
        nonmutating set { draft?.text = newValue }
    }

    private var selection: TextSelection? {
        get { draft?.selection }
        nonmutating set { draft?.selection = newValue }
    }

    private func insert(_ text: String) {
        if case .selection(let range)? = selection?.indices {
            let offset = source.distance(from: source.startIndex, to: range.lowerBound)
            source.replaceSubrange(range, with: text)
            selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + text.count))
        } else {
            source += text
        }
    }

    private func wrap(_ mark: String) {
        guard case .selection(let range)? = selection?.indices else { source += mark + mark; return }
        let offset = source.distance(from: source.startIndex, to: range.lowerBound)
        let chosen = String(source[range])
        source.replaceSubrange(range, with: mark + chosen + mark)
        selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + mark.count + chosen.count + (chosen.isEmpty ? 0 : mark.count)))
    }

    private func link() {
        guard case .selection(let range)? = selection?.indices else { source += "[]()"; return }
        let offset = source.distance(from: source.startIndex, to: range.lowerBound)
        let chosen = String(source[range])
        source.replaceSubrange(range, with: "[\(chosen)]()")
        selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + chosen.count + 3))
    }

    /// Starts the line the caret is on with a marker.
    private func prefix(_ marker: String) {
        let caret: String.Index
        if case .selection(let range)? = selection?.indices { caret = range.lowerBound } else { caret = source.endIndex }
        let lineStart = source[..<caret].lastIndex(of: "\n").map { source.index(after: $0) } ?? source.startIndex
        let offset = source.distance(from: source.startIndex, to: caret)
        source.insert(contentsOf: marker, at: lineStart)
        selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + marker.count))
    }
}

/// What an editor says about its draft, only when there is something wrong: a save that failed, or lines changed on both sides (EDT-08).
private struct DraftNotice: View {
    let draft: FileDraft

    var body: some View {
        if let failure = draft.failure {
            bar("Not saved yet: \(failure) Your text is kept on this iPhone and Ori tries again.") {
                Button("Try Now") { Task { await draft.save() } }
                Button("Copy My Text") { UIPasteboard.general.string = draft.text }
            }
        } else if draft.both {
            bar("Lines you changed were also changed elsewhere. Both versions are in the text, theirs first.") {
                Button("OK") { draft.both = false }
            }
        }
    }

    private func bar<Actions: View>(_ message: String, @ViewBuilder actions: () -> Actions) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(message)
            HStack(spacing: 20) { actions() }.fontWeight(.semibold)
        }
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal).padding(.vertical, 8)
        .background(.bar)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("draft-notice")
    }
}
