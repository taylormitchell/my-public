import SwiftUI

struct FolderView: View {
    let url: URL
    @EnvironmentObject private var workspace: Workspace
    @State private var entries: [Entry] = []
    @State private var query = ""

    struct Entry: Identifiable {
        let url: URL
        let isFolder: Bool
        var id: URL { url }
        var name: String { url.lastPathComponent }
    }

    var body: some View {
        List(shown) { entry in
            NavigationLink(value: entry.url) {
                Label(entry.name, systemImage: entry.isFolder ? "folder" : "doc.text")
            }
        }
        .navigationTitle(url.lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query)
        .refreshable { await workspace.sync("pull") }
        .overlay {
            if entries.isEmpty { EmptyFolder(status: workspace.status) }
        }
        .safeAreaInset(edge: .bottom) { SyncStatusBar(status: workspace.status) }
        .onAppear(perform: load)
        .onReceive(workspace.changed) { load() }
    }

    private var shown: [Entry] {
        query.isEmpty ? entries : entries.filter { $0.name.localizedCaseInsensitiveContains(query) }
    }

    private func load() {
        let urls = (try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? []
        entries = urls
            .map { url in
                let isFolder = (try? url.resolvingSymlinksInPath().resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                return Entry(url: URL(filePath: url.path, directoryHint: isFolder ? .isDirectory : .notDirectory), isFolder: isFolder)
            }
            .sorted { ($0.isFolder ? 0 : 1, $0.name.lowercased()) < ($1.isFolder ? 0 : 1, $1.name.lowercased()) }
    }
}

private struct EmptyFolder: View {
    @ObservedObject var status: SyncStatus

    var body: some View {
        ContentUnavailableView(status.syncing ? "Syncing" : "Empty", systemImage: "folder")
    }
}

private struct SyncStatusBar: View {
    @ObservedObject var status: SyncStatus

    var body: some View {
        HStack(spacing: 8) {
            if status.syncing { ProgressView() }
            SyncStatusText(status: status).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        }
        .frame(maxWidth: .infinity)
        .padding(8)
        .background(.bar)
    }
}

struct SyncStatusText: View {
    @ObservedObject var status: SyncStatus

    var body: some View { Text(status.text) }
}
