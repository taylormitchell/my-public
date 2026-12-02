import SwiftUI

/// A text file's source and the hash the service gave it, which a save sends back so a file changed elsewhere is never overwritten silently (EDT-08).
struct OriFileSource: Decodable {
    let content: String?
    let contentHash: String?
}

extension OriAPI {
    private struct PathRequest: Encodable { let path: String }
    private struct WriteRequest: Encodable { let path: String; let content: String; let expectedHash: String? }

    func readSource(_ path: String) async throws -> OriFileSource {
        try JSONDecoder().decode(OriFileSource.self, from: try await transport.call("/fs/read", body: JSONEncoder().encode(PathRequest(path: path))))
    }

    func writeFile(_ path: String, content: String, expectedHash: String?) async throws {
        _ = try await transport.call("/fs/write", body: JSONEncoder().encode(WriteRequest(path: path, content: content, expectedHash: expectedHash)))
    }
}

/// The document editor of a text file's whole source (EDT-10, FIL-05): Contacts-style edit mode with Cancel and Save in the bar; Markdown adds Preview and Markdown shortcuts above the keyboard, and any other text (HTML, plain text) is edited as monospaced source. Save writes a version only if the file is as it was read; otherwise it asks whether to overwrite or reload. A quick note has no Cancel or Preview and saves when left.
struct FileEditor: View {
    let path: String
    var quickNote = false
    @Binding var editing: Bool
    var onSaved: () -> Void = {}

    @EnvironmentObject private var store: OriStore
    @State private var source = ""
    @State private var saved = ""
    @State private var hash: String?
    @State private var loaded = false
    @State private var preview = false
    @State private var saving = false
    @State private var selection: TextSelection?
    @State private var conflict = false
    @State private var discarding = false
    @State private var linking = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var dirty: Bool { source != saved }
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
            if markdown, !quickNote {
                Button { preview.toggle(); focused = !preview } label: { Label(preview ? "Edit" : "Preview", systemImage: preview ? "pencil" : "eye") }
            }
            Spacer()
            Button { focused = false } label: { Label("Hide Keyboard", systemImage: "keyboard.chevron.compact.down") }
        }
        .labelStyle(.iconOnly)
    }

    var body: some View {
        Group {
            if !loaded {
                ProgressView()
            } else if preview {
                WebView(load: { $0.loadHTMLString(FileView.markdownPage(source), baseURL: nil) })
            } else {
                TextEditor(text: $source, selection: $selection)
                    .focused($focused)
                    .font(markdown ? .body : .system(.callout, design: .monospaced))
                    .padding(.horizontal, 14)
                    .autocorrectionDisabled(!markdown)
                    .textInputAutocapitalization(markdown ? .sentences : .never)
                    .overlay(alignment: .topLeading) {
                        if source.isEmpty { Text("Start writing").foregroundStyle(.tertiary).padding(.horizontal, 19).padding(.top, 8).allowsHitTesting(false) }
                    }
                    .accessibilityIdentifier("file-editor")
            }
        }
        .keyboardBar(visible: focused && loaded && !preview) { shortcutBar }
        .navigationBarBackButtonHidden(!quickNote)
        .toolbar {
            if !quickNote {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { if dirty { discarding = true } else { editing = false } } }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save(overwrite: false) } }.fontWeight(.semibold).disabled(!loaded || saving || !dirty)
            }
        }
        .task { await load() }
        .onAppear { if quickNote { Task { try? await Task.sleep(for: .milliseconds(500)); focused = true } } }
        .onDisappear {
            guard quickNote, dirty else { return }
            let (api, path, text, hash) = (store.api, path, source, hash)
            Task { try? await api.writeFile(path, content: text, expectedHash: hash) }
        }
        .sheet(isPresented: $linking) {
            OriItemChooser(title: "Link to Item") { item in
                linking = false
                insert("[\(item.label)](/\(item.resolved.path.replacingOccurrences(of: " ", with: "%20")))")
            }
        }
        .confirmationDialog("Discard your changes?", isPresented: $discarding, titleVisibility: .visible) {
            Button("Discard Changes", role: .destructive) { editing = false }
            Button("Keep Editing", role: .cancel) {}
        }
        .alert("File Changed Elsewhere", isPresented: $conflict) {
            Button("Overwrite") { Task { await save(overwrite: true) } }
            Button("Reload", role: .destructive) { Task { await load() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Saving would replace changes made somewhere else. Overwrite keeps your text; Reload discards it.")
        }
        .alert("Could Not Save", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func load() async {
        do {
            let read = try await store.api.readSource(path)
            source = read.content ?? ""
            saved = source
            hash = read.contentHash
            loaded = true
            if !quickNote { focused = true }
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }

    private func save(overwrite: Bool) async {
        saving = true
        defer { saving = false }
        do {
            try await store.api.writeFile(path, content: source, expectedHash: overwrite ? nil : hash)
            saved = source
            hash = try? await store.api.readSource(path).contentHash
            onSaved()
            if !quickNote { editing = false }
        } catch let failure as OriError where failure.status == 409 || failure.message.localizedCaseInsensitiveContains("changed") {
            conflict = true
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }

    // MARK: Shortcuts

    private func insert(_ text: String) {
        if let selection, case .selection(let range) = selection.indices {
            let offset = source.distance(from: source.startIndex, to: range.lowerBound)
            source.replaceSubrange(range, with: text)
            self.selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + text.count))
        } else {
            source += text
        }
    }

    private func wrap(_ mark: String) {
        guard let selection, case .selection(let range) = selection.indices else { source += mark + mark; return }
        let offset = source.distance(from: source.startIndex, to: range.lowerBound)
        let chosen = String(source[range])
        source.replaceSubrange(range, with: mark + chosen + mark)
        self.selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + mark.count + chosen.count + (chosen.isEmpty ? 0 : mark.count)))
    }

    private func link() {
        guard let selection, case .selection(let range) = selection.indices else { source += "[]()"; return }
        let offset = source.distance(from: source.startIndex, to: range.lowerBound)
        let chosen = String(source[range])
        source.replaceSubrange(range, with: "[\(chosen)]()")
        self.selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + chosen.count + 3))
    }

    /// Starts the line the caret is on with a marker.
    private func prefix(_ marker: String) {
        let caret: String.Index
        if let selection, case .selection(let range) = selection.indices { caret = range.lowerBound } else { caret = source.endIndex }
        let lineStart = source[..<caret].lastIndex(of: "\n").map { source.index(after: $0) } ?? source.startIndex
        let offset = source.distance(from: source.startIndex, to: caret)
        source.insert(contentsOf: marker, at: lineStart)
        selection = TextSelection(insertionPoint: source.index(source.startIndex, offsetBy: offset + marker.count))
    }
}
