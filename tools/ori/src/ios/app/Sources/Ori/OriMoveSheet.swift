import SwiftUI

/// Move To… (PLC-04): containers to search, recent ones first, each with its parent path. A tap moves.
/// What the chooser does with the destination: Move to…, Add to… (a link to each item in it, LNK-04) or Move and leave link (CLP-09).
enum MoveOperation {
    case move, linkInto, leaveLinks

    var title: String {
        switch self {
        case .move: "Move To"
        case .linkInto: "Add To"
        case .leaveLinks: "Move and Leave Link"
        }
    }
}

struct OriMoveSheet: View {
    let paths: [String]
    var operation: MoveOperation = .move
    /// `ori-view`'s Move plan when a row is linked rather than moved (ORI-213).
    var rows: [MoveRow]? = nil
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var presenter: OriPresenter
    @EnvironmentObject private var nav: OriNav
    @State private var query = ""
    @State private var found: [OriItem] = []
    @State private var error: String?

    private static let recentsKey = "oriRecentMoveTargets"

    private var recents: [String] { UserDefaults.standard.stringArray(forKey: Self.recentsKey) ?? [] }

    /// A container the items cannot go into: where they already are, or themselves and what they hold.
    private func allowed(_ container: String) -> Bool {
        !paths.allSatisfy { ($0 as NSString).deletingLastPathComponent == container }
            && paths.allSatisfy { container != $0 && !container.hasPrefix($0 + "/") }
    }

    private var known: [OriItem] {
        var seen: Set<String> = []
        return store.listings.values.flatMap { [$0.directory] + $0.entries.map(\.resolved) }
            .filter { $0.isContainer && seen.insert($0.path).inserted }
    }

    private func item(_ path: String) -> OriItem? { known.first { $0.path == path } }

    private var title: String {
        paths.count == 1 ? ((paths[0] as NSString).lastPathComponent) : "\(paths.count) items"
    }

    var body: some View {
        NavigationStack {
            List {
                if query.isEmpty {
                    let recent = recents.filter(allowed)
                    if !recent.isEmpty {
                        Section("Recent") { ForEach(recent, id: \.self) { destination($0, item: item($0)) } }
                    }
                    Section("Containers") {
                        if allowed("") { destination("", item: nil) }
                        ForEach(known.filter { allowed($0.path) && !recent.contains($0.path) }.sorted { $0.path < $1.path }) { destination($0.path, item: $0) }
                    }
                } else {
                    ForEach(found.filter { $0.isContainer && allowed($0.path) }) { destination($0.path, item: $0) }
                    if found.isEmpty { ContentUnavailableView.search(text: query) }
                }
                if let error {
                    Text(error).foregroundStyle(.red).font(.footnote)
                }
            }
            .navigationTitle(operation.title)
            .navigationSubtitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Containers")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { presenter.sheet = nil } }
            }
            .task(id: query) {
                guard !query.isEmpty else { return }
                try? await Task.sleep(for: .milliseconds(200))
                guard !Task.isCancelled else { return }
                found = (try? await store.api.search(query)) ?? []
            }
        }
    }

    private func destination(_ path: String, item: OriItem?) -> some View {
        Button { Task { await move(to: path) } } label: {
            HStack(spacing: 12) {
                if let item, item.isTodo {
                    TodoGlyph(state: store.state(of: item)).frame(width: 28)
                } else {
                    Image(systemName: path.isEmpty ? "externaldrive.fill" : "folder.fill").foregroundStyle(.tint).frame(width: 28)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(path.isEmpty ? store.workspaceName : item?.label ?? (path as NSString).lastPathComponent)
                    if !path.isEmpty {
                        Text("/" + (path as NSString).deletingLastPathComponent).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("move-\(path)")
    }

    private func move(to path: String) async {
        do {
            switch operation {
            case .move:
                if let rows {
                    let message = try await store.api.viewMove(rows, to: path)
                    let history = store.history
                    Notices.shared.show(message, action: "Undo") { await history.undo() }
                } else {
                    try await store.api.move(paths, to: path)
                }
            case .linkInto: for target in paths { _ = try await store.api.createSymlink(parent: path, target: target, relativeTo: nil, position: "top") }
            case .leaveLinks: try await store.api.moveAndLeaveLinks(paths, to: path)
            }
            var recent = recents.filter { $0 != path }
            recent.insert(path, at: 0)
            UserDefaults.standard.set(Array(recent.prefix(6)), forKey: Self.recentsKey)
            if operation != .linkInto, let page = presenter.followMove, paths.contains(page.path) {
                let moved = path.isEmpty ? (page.path as NSString).lastPathComponent : "\(path)/\((page.path as NSString).lastPathComponent)"
                await store.load(moved)
                nav.follow(to: moved, file: page.file)
            }
            presenter.followMove = nil
            await store.refresh()
            presenter.sheet = nil
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }
}
