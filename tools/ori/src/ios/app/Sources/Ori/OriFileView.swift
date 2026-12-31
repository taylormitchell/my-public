import SwiftUI
import OriEngine

/// An opened file (FIL-05): shown by the viewer the Rust core's `fileKind` gives its name, so it opens as on the web and the desktop. Markdown is rendered, code highlighted, CSV and TSV a table and JSON a tree, all read through the service; an HTML file runs as a page (`HTMLPage`); binary files need the real bytes and show in Quick Look from the Tide replica on this phone, or from my-server when the replica lacks them. Every text file the service can edit (its whole source read, not truncated) has Edit (EDT-10), which opens its source; a quick note opens straight into the editor, and a database link shows its tables.
struct OriFileView: View {
    let path: String
    var quickNote = false
    /// Where the file was reached through a symlink or query (NAV-03); the file's own path when it was opened at its location.
    var via: String? = nil
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var workspace: Workspace
    @State private var file: Result<OriFileContent, OriError>?
    @State private var item: OriItem?
    @State private var editing: Bool
    /// What was typed, shown while the file does not hold it yet.
    @State private var typed: String?

    init(path: String, quickNote: Bool = false, via: String? = nil) {
        self.path = path
        self.quickNote = quickNote
        self.via = via
        _editing = State(initialValue: quickNote)
    }

    private var editable: Bool {
        guard item?.kind != .database, case .success(let file)? = file else { return false }
        return file.content != nil && !file.truncated
    }

    var body: some View {
        Group {
            if editing {
                FileEditor(path: path, quickNote: quickNote, onDone: { text in
                    if case .success(let file)? = file, file.content != text { typed = text }
                    editing = false
                }, onSaved: { Task { await load() } })
            } else if item?.kind == .database {
                OriDatabaseView(path: path)
            } else {
                content
            }
        }
            .toolbar {
                if !editing, editable {
                    ToolbarItem(placement: .topBarTrailing) { Button("Edit") { editing = true }.accessibilityIdentifier("edit-file") }
                }
            }
            .searchBar(page: path, hidden: editing)
            .navigationTitle((path as NSString).lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
            .navigationSubtitle(stops.map { store.label(of: $0) }.joined(separator: " › "))
            .toolbarTitleMenu {
                PageCommandItems(path: path, item: item)
                Section {
                    ForEach(stops, id: \.self) { stop in
                        Button { nav.openPage(stop) } label: { Label(store.label(of: stop), systemImage: stop.isEmpty ? "externaldrive" : "folder") }
                    }
                }
                if via != nil { LocationLink(path: path) { nav.path.append(OriRoute.file(path)) } }
            }
            .task { await store.open(path) }
            .task { await load() }
            .onChange(of: store.refreshes) { if !editing { Task { await load() } } }
            .syncRefreshable { await load() }
            .onAppear { store.noteOpened(path) }
            .traced(path, seen)
            .banner()
    }

    /// What the file's page shows, for `Trace`.
    private var seen: PageSeen {
        if editing { return PageSeen(blank: false, text: "shows the editor") }
        if item?.kind == .database { return PageSeen(blank: false, text: "shows a database") }
        if kind.viewer == "html" { return PageSeen(blank: false, text: "shows a web page") }
        return switch file {
        case nil: .blank
        case .failure(let error): .error(error.message)
        case .success(let file): PageSeen(blank: false, text: "shows \(file.content == nil ? "a \(kind.mediaType) file, \(inReplica ? "from this phone" : "asked of my-server")" : "\(kind.viewer) text"), \(Trace.size(file.size))\(file.truncated ? ", cut short" : "")")
        }
    }

    private var stops: [String] {
        let parts = (via ?? path).split(separator: "/").map(String.init)
        return [""] + parts.indices.dropLast().map { parts[...$0].joined(separator: "/") }
    }

    private var replica: URL { URL(filePath: workspace.root.appending(path: path).path, directoryHint: .notDirectory) }
    private var inReplica: Bool { FileManager.default.fileExists(atPath: replica.path) }

    private var version: String? {
        guard case .success(let file)? = file else { return nil }
        return file.content
    }

    private var kind: FileKind { fileKind(name: path) }

    @ViewBuilder private var content: some View {
        if kind.viewer == "html" {
            // A page runs from its file, so until that holds what was typed its source shows.
            if let typed { CodeFileView(text: typed, language: kind.language) } else { HTMLPage(path: path, version: version) }
        } else {
            readContent
        }
    }

    @ViewBuilder private var readContent: some View {
        switch file {
        case nil:
            ProgressView()
        case .failure(let error):
            ContentUnavailableView {
                Label("Could Not Open", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error.message)
            } actions: {
                Button("Retry") { Task { await load() } }.buttonStyle(.borderedProminent)
            }
        case .success(let file):
            fileBody(file)
        }
    }

    @ViewBuilder private func fileBody(_ file: OriFileContent) -> some View {
        let kind = kind
        let content = typed ?? file.content
        if kind.viewer == "markdown", let markdown = content, !file.truncated {
            WebView(content: .markdown(markdown))
        } else if let text = content, !file.truncated, kind.viewer == "code" {
            CodeFileView(text: text, language: kind.language)
        } else if let text = content, !file.truncated, kind.viewer == "table" {
            TableFileView(text: text, tabs: kind.mediaType == "text/tab-separated-values")
        } else if let text = content, !file.truncated, kind.viewer == "json" {
            JSONFileView(text: text)
        } else if let text = content {
            ScrollView([.vertical, .horizontal]) {
                Text(text).font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding()
            }
        } else if inReplica {
            QuickLookView(url: replica)
        } else {
            RemoteQuickLook(path: path)
        }
    }

    private func load() async {
        item = try? await store.api.get(path)
        do {
            file = .success(try await store.api.readFile(path))
            typed = FileDraft.unsavedText(path)
        } catch where error.isCancellation {
        } catch {
            file = .failure((error as? OriError) ?? OriError(message: error.localizedDescription))
        }
    }
}

enum OriFileKind {
    static func isMarkdown(_ path: String) -> Bool { fileKind(name: path).viewer == "markdown" }
    static func isHTML(_ path: String) -> Bool { fileKind(name: path).viewer == "html" }
}
