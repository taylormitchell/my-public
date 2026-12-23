import SwiftUI
import OriEngine

enum OriRoute: Hashable {
    case page(String)
    case file(String)
    case note(String)
    case section(page: String, heading: String)
    case comment(String)
    case trash
    /// An item opened through the symlink or query that led to it (NAV-03): `via` is its path there, which the caption names, and the item lives at `path`.
    case through(path: String, via: String, file: Bool)

    init(_ item: OriItem, via: String? = nil) {
        let link = item.entryKind == "symlink" ? item.path : nil
        let item = item.resolved
        if let via = via ?? link {
            self = .through(path: item.path, via: via, file: !item.isContainer)
        } else {
            self = item.isContainer ? .page(item.path) : .file(item.path)
        }
    }

    /// The route for `Trace`, without a heading's words.
    var name: String {
        switch self {
        case .page(let path): "page \(Trace.name(path))"
        case .file(let path): "file \(path)"
        case .note(let path): "new note \(path)"
        case .section(let page, _): "a heading of \(Trace.name(page))"
        case .comment(let path): "comment \(path)"
        case .trash: "trash"
        case .through(let path, let via, _): "\(path) through \(via)"
        }
    }
}

/// The navigation stack's path. Back is the stack's own button and swipe; Up pushes an ancestor (NAV-04, NAV-05).
@MainActor
final class OriNav: ObservableObject {
    @Published var path = NavigationPath()

    /// A web link opens in the browser and a session link opens its session, as tapping its glyph does on the web; anything else opens as a page.
    func open(_ item: OriItem, query: String? = nil) {
        let via = query.map { "\($0)/\((item.path as NSString).lastPathComponent)" }
        if let uri = item.resolved.linkDetails?.open ?? item.resolved.link?["uri"]?.string, let url = URL(string: uri), url.scheme?.hasPrefix("http") == true || item.resolved.opensLink {
            UIApplication.shared.open(url)
        } else {
            path.append(OriRoute(item, via: via))
        }
    }

    func openPage(_ path: String) { self.path.append(OriRoute.page(path)) }

    /// Opens an item search result with a physical route (NAV-03): the stack becomes the workspace root, each folder above the item and the item, so Back goes up to its parent, and the page left, `from`, goes first in Recent. PA-52: the web keeps browser history instead, so swipe-back returns to the page left and the Location sheet goes up (ORI-177). Reason: browsers own history.
    func jump(to item: OriItem, from: String? = nil) {
        let item = item.resolved
        if let uri = item.link?["uri"]?.string, let url = URL(string: uri), url.scheme?.hasPrefix("http") == true {
            UIApplication.shared.open(url)
            return
        }
        let parts = item.path.split(separator: "/").map(String.init)
        var next = NavigationPath()
        next.append(OriRoute.page(""))
        for index in parts.indices.dropLast() { next.append(OriRoute.page(parts[...index].joined(separator: "/"))) }
        next.append(OriRoute(item))
        OriRecents.jump(from: from, to: item.path)
        path = next
    }
}

/// Home is the root of the stack; folders, todos, queries and files push onto it.
struct OriRoot: View {
    @EnvironmentObject private var workspace: Workspace
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var store: OriStore
    @StateObject private var nav = OriNav()
    @StateObject private var presenter = OriPresenter()

    private let local: Bool

    init(api: OriAPI) {
        local = api.transport is RoutingTransport
        _store = StateObject(wrappedValue: OriStore(api: api, host: api.transport.host))
    }

    var body: some View {
        NavigationStack(path: $nav.path) {
            HomeView()
                .navigationDestination(for: OriRoute.self) { route in
                    Group {
                        switch route {
                        case .page(let path): OriPageView(path: path)
                        case .through(let path, let via, let file):
                            if !file { OriPageView(path: path, via: via) } else if RunePage.serves(path) { RunePage(route: path) } else if path.hasSuffix(".decision.md") { DecisionView(path: path) } else { OriFileView(path: path, via: via) }
                        case .file(let path): if RunePage.serves(path) { RunePage(route: path) } else if path.hasSuffix(".decision.md") { DecisionView(path: path) } else { OriFileView(path: path) }
                        case .note(let path): OriFileView(path: path, quickNote: true)
                        case .section(let page, let heading): OriSectionView(page: page, heading: heading)
                        case .comment(let path): CommentPage(path: path)
                        case .trash: OriTrashView()
                        }
                    }
                    .onAppear { Trace.shared.note("show", route.name) }
                    // A link, a reminder or a jump replaces the whole stack, and without this SwiftUI keeps the view at each depth for its new route: no `onAppear`, no `.task`, so nothing reads the new page.
                    .id(route)
                }
                .navigationDestination(for: URL.self) { url in
                    if url.hasDirectoryPath { FolderView(url: url) } else { FileView(url: url) }
                }
        }
        .task { await QuickNoteDraft.restoreLeftovers(api: store.api) }
        .modifier(ShakeToUndo())
        .modifier(PageRenameAlert())
        .dismissesKeyboardOnTapOutside()
        .environmentObject(store)
        .environmentObject(store.history)
        .environmentObject(nav)
        .environmentObject(presenter)
        .overlay {
            if let opening = presenter.palette {
                OriPaletteView(opening: opening)
                    .environmentObject(store)
                    .environmentObject(nav)
                    .environmentObject(presenter)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: presenter.palette)
        .overlay(alignment: .bottom) { NoticeBanner() }
        .overlay(alignment: .top) { if local { IndexBanner() } }
        .onReceive(NotificationCenter.default.publisher(for: .oriLinksHydrated)) { _ in Task { await store.refresh() } }
        .onReceive(NotificationCenter.default.publisher(for: .oriIndexCaughtUp)) { _ in Task { await store.pollNow() } }
        .animation(.default, value: Notices.shared.current?.id)
        .sheet(item: $presenter.sheet) { sheet in
            OriSheetView(sheet: sheet)
                .environmentObject(workspace)
                .environmentObject(store)
                .environmentObject(store.history)
                .environmentObject(nav)
                .environmentObject(presenter)
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            await store.history.open()
            Fresh.mark("store.refresh start")
            await store.refresh()
            Fresh.mark("store.refresh done")
            await store.watch()
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            await store.watchLive()
        }
        .task(id: scenePhase) {
            guard scenePhase == .active, local else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                await workspace.sync("timer")
            }
        }
        .onOpenURL(perform: open)
        .onReceive(ReminderNotifications.shared.$opening.compactMap { $0 }) { path in
            ReminderNotifications.shared.opening = nil
            Trace.shared.note("do", "opened from a reminder: \(path)")
            show(path)
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            await applyShared(opening: nil)
            await SharedItems.shared.writeTargets()
        }
        .onAppear {
            if !workspace.tokenSet { presenter.sheet = .syncSetup }
            // `xcrun simctl launch booted org.taylormitchell.ori -oriOpen <path>` opens a path in Ori, for checking a view in the simulator.
            if let path = UserDefaults.standard.string(forKey: "oriOpen") { openInOri(path) }
            // `-oriZoom "<page>|<heading path>"` opens a heading's section in the simulator.
            if let zoom = UserDefaults.standard.string(forKey: "oriZoom")?.split(separator: "|").map(String.init), zoom.count == 2 {
                nav.path.append(OriRoute.section(page: zoom[0], heading: zoom[1]))
            }
        }
    }

    /// Opens a path as Ori pages: each folder above it, then the file in its file view or the folder as a page, so Back goes up to the parent. A path that has not synced yet opens as a page, which loads or shows its usual not-found state.
    private func openInOri(_ path: String) {
        presenter.sheet = nil
        nav.path = NavigationPath()
        let parts = path.split(separator: "/").map(String.init)
        for index in parts.indices.dropLast() { nav.openPage(parts[...index].joined(separator: "/")) }
        var directory: ObjCBool = false
        // A path the replica does not have yet (a first launch still syncing) is a file when its extension is one Ori shows.
        let exists = FileManager.default.fileExists(atPath: Workspace.replicaRoot.appending(path: path).path, isDirectory: &directory)
        let isFile = exists ? !directory.boolValue : !(path as NSString).pathExtension.isEmpty && fileKind(name: path).viewer != "none"
        if isFile { nav.path.append(OriRoute.file(path)) } else { nav.openPage(path) }
    }

    private func show(_ path: String) {
        presenter.sheet = nil
        nav.path = NavigationPath()
        let parts = path.split(separator: "/").map(String.init)
        for index in parts.indices { nav.openPage(parts[...index].joined(separator: "/")) }
    }

    /// Applies what the share extension queued; `ori://share?open=<folder>`, the extension's Open in Ori, then opens the folder, and otherwise a notice offers it.
    private func applyShared(opening: String?) async {
        let parents = await SharedItems.shared.apply()
        if !parents.isEmpty { await store.refresh() }
        if let opening {
            show(opening)
        } else if let last = parents.last {
            let place = last.isEmpty ? "the workspace root" : last
            Notices.shared.show(parents.count == 1 ? "Added a shared item to \(place)" : "Added \(parents.count) shared items", action: "Open") { show(last) }
        }
    }

    // ori://open/areas/home/note.md opens each folder as an Ori page, then the file; ori://sync-token sets this phone's R2 token; ori://share applies what was shared; ori://show and ori://new are the Today widget's.
    private func open(_ link: URL) {
        Trace.shared.note("do", "opened from a link: \(link.host() ?? "")\(link.host() == "sync-token" ? "" : " \(link.path)")")
        if link.host() == "share" {
            let opening = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "open" }?.value
            Task { await applyShared(opening: opening) }
            return
        }
        // The Today widget's links: a todo opens over Today, and Add opens Today with a new draft.
        if link.host() == "show" || link.host() == "new" {
            let path = String(link.path.dropFirst())
            presenter.sheet = nil
            nav.path = NavigationPath()
            nav.openPage(TodaySnapshot.page)
            if link.host() == "new" {
                Task {
                    await store.load(path)
                    // A draft that starts while the app is still coming to the front, or while Today slides in, loses its focus and ends at once.
                    for _ in 0..<20 where UIApplication.shared.applicationState != .active { try? await Task.sleep(for: .milliseconds(100)) }
                    try? await Task.sleep(for: .milliseconds(500))
                    OriComposer.shared.start(store.defaultDraftKind(path), in: DraftPlacement(page: path), store: store)
                }
            } else if path != TodaySnapshot.page {
                nav.openPage(path)
            }
            return
        }
        if link.host() == "sync-token" {
            if workspace.setToken(link: link.absoluteString) {
                if case .syncSetup = presenter.sheet { presenter.sheet = nil }
                Notices.shared.show("Sync token saved")
            } else {
                presenter.sheet = .syncSetup
            }
            return
        }
        guard link.scheme == "ori", link.host() == "open" else { return }
        openInOri(String(link.path.dropFirst()))
    }
}

/// What the web's sidebar holds (WSP-04) as the stack's root list. Search sits under the title; New in the bottom toolbar.
struct HomeView: View {
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var workspace: Workspace
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @Environment(\.scenePhase) private var scenePhase
    @State private var query = ""
    @State private var editMode = EditMode.inactive
    @State private var now = Date()

    private func remove(_ removed: [Favourite]) {
        let paths = Set(removed.map(\.path))
        let status = removed.count == 1 ? "Removed \(removed[0].label) from favourites" : "Removed \(removed.count) favourites"
        Task { await store.saveFavourites(store.favourites.filter { !paths.contains($0.path) }, status: status) }
    }

    var body: some View {
        List {
            if !workspace.tokenSet {
                Section {
                    Button { presenter.sheet = .syncSetup } label: {
                        Label { Text("Set Up Sync") } icon: { Image(systemName: "key.fill").foregroundStyle(.orange) }
                    }
                    .accessibilityIdentifier("sync-setup")
                } footer: {
                    Text("This iPhone has no sync token, so it does not sync. Add the token from `bun run ios:token` on my-pc.")
                }
            }
            SyncHealthSection(status: workspace.status, now: now)
            Section("Favourites") {
                ForEach(store.favourites) { favourite in
                    Group {
                        if let item = favourite.item {
                            NavigationLink(value: OriRoute(item)) {
                                Label { Text(item.label) } icon: { favouriteIcon(item) }
                            }
                        } else {
                            Label { Text(favourite.label) } icon: { Image(systemName: "questionmark.folder") }
                                .foregroundStyle(.secondary)
                        }
                    }
                    .swipeActions {
                        Button("Remove", role: .destructive) { remove([favourite]) }
                    }
                }
                .onMove { from, to in
                    var next = store.favourites
                    next.move(fromOffsets: from, toOffset: to)
                    Task { await store.saveFavourites(next, status: "Reordered favourites") }
                }
                .onDelete { offsets in remove(offsets.map { store.favourites[$0] }) }
            }
            Section("Workspace") {
                NavigationLink(value: OriRoute.page("")) {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(store.workspaceName)
                            if !store.host.isEmpty { Text(store.host).font(.subheadline).foregroundStyle(.secondary) }
                        }
                    } icon: {
                        Image(systemName: "externaldrive.fill").foregroundStyle(.tint)
                    }
                }
                NavigationLink(value: OriRoute.trash) {
                    Label { Text("Trash") } icon: { Image(systemName: "trash").foregroundStyle(.tint) }
                }
                NavigationLink(value: workspace.root) {
                    Label { Text("Files on this iPhone") } icon: { Image(systemName: "iphone").foregroundStyle(.tint) }
                }
            }
        }
        .listStyle(.insetGrouped)
        .overlay { OriSearchLayer(query: query) }
        .navigationTitle("Ori")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search items and commands")
        .environment(\.editMode, $editMode)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if editMode.isEditing {
                    Button("Done") { withAnimation { editMode = .inactive } }.bold()
                } else {
                    Menu {
                        HistoryMenuItems()
                        Button { withAnimation { editMode = .active } } label: { Label("Edit Favourites", systemImage: "pencil") }
                            .disabled(store.favourites.isEmpty)
                        Button { presenter.sheet = .settings } label: { Label("Workspace Settings", systemImage: "gearshape") }
                        Button { presenter.sheet = .help } label: { Label("Help", systemImage: "questionmark.circle") }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
            }
        }
        .searchBar(page: nil, plus: true, fromHome: true, hidden: editMode.isEditing)
        .syncRefreshable { await store.loadHome() }
        .task { await store.loadHome() }
        .task(id: scenePhase) {
            while !Task.isCancelled {
                now = Date()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .banner()
    }

    @ViewBuilder private func favouriteIcon(_ item: OriItem) -> some View {
        if item.isTodo {
            TodoGlyph(state: item.todoState)
        } else if item.emoji == "☀️" {
            Image(systemName: "sun.max.fill").foregroundStyle(.yellow)
        } else if let emoji = item.emoji {
            Text(emoji)
        } else {
            Image(systemName: item.isContainer ? "folder" : "doc").foregroundStyle(.tint)
        }
    }
}

/// Home's word that this iPhone's copy may be behind (WSP-11), and nothing while sync is healthy. A tap syncs; a failure says why.
/// PA-57: iOS keeps its own copy of the workspace and shows its sync health on Home; the web reads a service's checkout and shows none, and the native desktop app shows only its sync dot (ORI-187, ORI-198). Reason: only a client that holds its own copy can fall behind it.
struct SyncHealthSection: View {
    @EnvironmentObject private var workspace: Workspace
    @ObservedObject var status: SyncStatus
    let now: Date

    var body: some View {
        if let warning = status.warning(at: now) {
            Section {
                Button { Task { await workspace.sync("indicator") } } label: {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(warning.title)
                            Group {
                                if status.syncing, let failure = status.failure {
                                    Text("Couldn't sync: \(failure). Trying again…").lineLimit(3)
                                } else if status.syncing, now.timeIntervalSince(status.started) >= 60 {
                                    Text("Syncing for \(max(1, Int(now.timeIntervalSince(status.started) / 60))) min…")
                                } else if status.syncing {
                                    Text("Syncing…")
                                } else if let failure = status.failure {
                                    Text("Couldn't sync: \(failure)").lineLimit(3)
                                } else if let detail = warning.detail {
                                    Text(detail)
                                }
                            }
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        }
                    } icon: {
                        if status.syncing {
                            ProgressView()
                        } else {
                            Image(systemName: "exclamationmark.arrow.triangle.2.circlepath").foregroundStyle(.orange)
                        }
                    }
                }
                .disabled(status.syncing)
                .accessibilityIdentifier("sync-health")
            }
        }
    }
}
