import OriEngine
import SwiftUI

/// The client's UI state over `ori-store` (`RowSource.core`, "Store" in `core/README.md`), which decides what a page reads, holds the answers, guards a write's prediction against reloads (ASY-01) and builds the rows. This runs its reads over `api` and keeps typed copies of the listings, queries and comment pages it holds for the screens' labels, plus favourites, todos whose completion is waiting on the service (ASY-02) and this device's display choices.
@MainActor
final class OriStore: ObservableObject {
    let api: OriAPI
    let host: String

    /// Decoded from what the store holds, again whenever its answer changes (`project`).
    @Published private(set) var listings: [String: OriListing] = [:]
    @Published private(set) var queries: [String: OriQuery] = [:]
    @Published private(set) var commentPages: [String: OriCommentPage] = [:]
    @Published private(set) var failures: [String: OriFailure] = [:]
    /// Why a page is not drawn when no read failed, by `kind:path`: an answer that did not decode, or a page still not loaded after a while.
    @Published private(set) var faults: [String: String] = [:]
    @Published private(set) var disclosure: [DisclosureKey: DisclosureState] = [:]
    @Published private(set) var config: OriConfig?
    @Published private(set) var favourites: [Favourite] = []
    @Published private(set) var predicted: [String: TodoState] = [:]
    @Published private(set) var pending: Set<String> = []
    @Published private(set) var removing: [String] = []
    /// Counts changes to what the store holds, so a page builds again.
    @Published private(set) var revision = 0
    @Published var allComments: Set<String> = []
    @Published var revealed: Set<String> = []
    @Published var revealedFileRows: Set<String> = []
    @Published var collapsedGroups: [String: Set<String>] = [:]
    @Published var banner: String? { didSet { if banner != oldValue { banner.map(Trace.shared.said) ?? Trace.shared.note("say", "message cleared") } } }
    @Published var showHidden = false

    private var showing: [String: Int] = [:]
    private var cursor: Int?
    /// The stamp of each answer a typed copy was decoded from, by `kind:path`.
    private var stamps: [String: UInt64] = [:]
    /// Rows a page shows the contents of without being expanded (a file shown as its content), by page.
    private var contents: [String: Set<String>] = [:]
    private var inFlight = 0
    /// The ids of the reads asked and not yet answered.
    private var unanswered: Set<UInt32> = []
    private struct ReadAnswer: Sendable {
        let id: UInt32
        let work: Int
        let result: Result<Data, Error>
    }
    /// Counts the beginnings and ends of favourites writes, so a read that spans one is known to be older than it.
    private var favouritesWrites = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []

    /// This launch's undo history; every change made through `api` is reported to it.
    let history: OriHistory

    init(api: OriAPI, host: String) {
        let history = OriHistory()
        history.transport = api.transport
        self.history = history
        self.api = OriAPI(transport: HistoryTransport(inner: api.transport, history: history))
        self.host = host
        Trace.shared.note("app", "made a store for \(host)")
        Trace.shared.show = { [weak self] path, message in MainActor.assumeIsolated { self?.stalled(path, message) } }
        Trace.shared.holds = { [weak self] path in MainActor.assumeIsolated { self?.held(path) ?? "its store is gone" } }
        history.reload = { [weak self] in
            await self?.refresh()
            try? await self?.loadFavourites()
        }
    }

    var workspaceName: String { config.map { ($0.workspaceRoot as NSString).lastPathComponent } ?? "my" }

    let source = RowSource()
    private var core: PageStore { source.core }

    /// The rows `ori-view` builds for a page (or the section under a heading), from what the store loaded, compose's drafts and edits, and the device's layout and grouping; `logged` notes what a page draws in test mode's frame log.
    func rows(_ path: String, zoom: (heading: String, level: Int)? = nil, logged: Bool = false) -> [OriRow] {
        let started = DispatchTime.now().uptimeNanoseconds
        let rows = source.page(path, data: rowData(), zoom: zoom)
        let ms = Int((DispatchTime.now().uptimeNanoseconds - started) / 1_000_000)
        // It runs on the main thread each time the page draws, so the screen is frozen meanwhile.
        if ms >= 100 { Trace.shared.note("page", "\(Trace.name(path)): building its \(rows.count) rows took \(Trace.span(ms)) of the main thread") }
        if logged { FrameLog.shared?.note(page: path, rows: rows) }
        return rows
    }

    func rowData() -> RowData {
        var data = RowData(listings: listings, queries: queries, comments: commentPages, disclosure: disclosure, revealed: revealed, revealedFileRows: revealedFileRows, collapsedGroups: collapsedGroups)
        data.showHidden = showHidden
        data.removals = removing
        data.layout = OriViewOptions.shared.layout.rawValue
        data.groupings = OriViewOptions.shared.groupings
        data.contents = contents
        data.allComments = allComments
        data.heldItem = source.item
        return data
    }

    /// A folder's or todo's name as the route shows it: its title when its listing is loaded.
    func label(of path: String) -> String {
        if path.isEmpty { return workspaceName }
        return listings[path]?.directory.label ?? (path as NSString).lastPathComponent
    }

    /// The user came to this page: it goes to Recents here, and its `openedAt` moves on every device.
    func noteOpened(_ path: String) {
        OriRecents.note(path)
        guard !path.isEmpty else { return }
        #if !targetEnvironment(simulator)
        // The simulator is not the user, and its opens would sync like a phone's.
        Task { try? await api.opened(path) }
        #endif
    }

    // MARK: Loading

    /// Shows `path`'s page from what the store holds, reading only what is missing or stale.
    func open(_ path: String) async {
        if let entry = listings[(path as NSString).deletingLastPathComponent]?.byPath[path]?.resolved { core.hint(path: path, kind: entry.storeKind) }
        await read(path)
    }

    /// Reads `path`'s page again after a write that may have changed it. Its listing or query read brings its item along, so a
    /// folder that became a query (or the reverse) reads as one next; forgetting the item would leave the page without rows meanwhile.
    func load(_ path: String) async {
        core.changed()
        await read(path)
    }

    /// What an expanded row, or a file row shown as its content, waits on; a failed read is read again.
    func loadExpansion(_ path: String, page: String? = nil) async {
        if let page, !rowData().expandedPaths(page).values.contains(path) { contents[page, default: []].insert(path) }
        for kind in ["item", "listing", "query", "content"] where (try? core.failure(kind: kind, path: path)) ?? nil != nil {
            try? core.forget(kind: kind, path: path)
        }
        await loadShown()
    }

    /// Reads the page again when a page's Retry asks.
    func retry(_ path: String) async {
        Trace.shared.note("do", "Retry on \(Trace.name(path))")
        // An answer that did not decode keeps its stamp, so only a new read of it is decoded again.
        if fault(of: path) != nil {
            for kind in ["item", "listing", "query"] {
                try? core.forget(kind: kind, path: path)
                stamps["\(kind):\(path)"] = nil
                faults["\(kind):\(path)"] = nil
            }
            faults["read:\(path)"] = nil
            faults["stalled:\(path)"] = nil
        }
        await read(path)
        await loadExpansion(path)
    }

    /// Comments were added, edited or removed on `path`.
    func commentsChanged(_ path: String) async {
        try? core.forget(kind: "comments", path: path)
        await read(path)
    }

    /// Runs the read loop in a task of its own, so a view that goes away does not cancel reads the store has marked in flight.
    private func read(_ path: String) async {
        await Task { await self.readLoop(path) }.value
    }

    /// `ori-store`'s loop: ask what the page waits on, send it all at once, hand each answer back, until nothing is missing. What
    /// another loop has in flight is waited for.
    private func readLoop(_ path: String) async {
        while true {
            let page = source.storePage(path, data: rowData())
            let reads: [[String: Any]]
            do {
                reads = try JSONSerialization.jsonObject(with: Data(core.reads(page: page).utf8)) as? [[String: Any]] ?? []
            } catch {
                fault("listing:\(path)", "Couldn't work out what \(path) needs: \(error)", path: path)
                return
            }
            if reads.isEmpty {
                let ready = (try? core.ready(page: page)) == true
                if inFlight == 0 || ready {
                    // Normal while a write is open, which holds back reads of what it changes; an error only when that leaves nothing to draw.
                    if !ready {
                        let drawable = listings[path] != nil || failures[path] != nil || ((try? core.heldJson(kind: "content", path: path)) ?? nil) != nil
                        Trace.shared.note(drawable ? "page" : "error", "every read for \(Trace.name(path)) ended but the store says the page is not ready\(drawable ? "" : ", and there is nothing to draw")")
                    }
                    return
                }
                await withCheckedContinuation { waiting.append($0) }
                continue
            }
            inFlight += reads.count
            let api = api
            await withTaskGroup(of: ReadAnswer.self) { group in
                for read in reads {
                    guard let id = read["id"] as? Int, let route = read["route"] as? String, let body = try? JSONSerialization.data(withJSONObject: read["body"] ?? [:]) else { continue }
                    let work = Trace.shared.begin("read", "\(Trace.subject(route, body)) for page \(Trace.name(path))", step: "asked")
                    unanswered.insert(UInt32(id))
                    // Keep this a struct, built once after the read. Swift 6.3 and 6.4 lose the first element of a tuple a child task
                    // returns from both arms of a `do`/`catch` in a release build: github.com/swiftlang/swift/issues/94708
                    group.addTask {
                        let result: Result<Data, Error>
                        do {
                            result = .success(try await Trace.$reading.withValue(work) { try await api.read(route, body: body) })
                        } catch {
                            result = .failure(error)
                        }
                        Trace.shared.step(work, "waiting for the main thread")
                        return ReadAnswer(id: UInt32(id), work: work, result: result)
                    }
                }
                for await answer in group {
                    inFlight -= 1
                    if unanswered.remove(answer.id) == nil {
                        let message = "An answer came back for read \(answer.id), which was not asked. This is a fault in Ori."
                        Trace.shared.end(answer.work, failure: message)
                        fault("read:\(path)", message, path: path)
                    } else {
                        Trace.shared.step(answer.work, "drawing from it")
                        switch answer.result {
                        case .success(let data):
                            let used = receive(answer.id, data, nil)
                            Trace.shared.end(answer.work, "\(Trace.size(data.count))\(used ? "" : ", which the store did not use")")
                        case .failure(let error):
                            _ = receive(answer.id, nil, error)
                            Trace.shared.end(answer.work, failure: error.localizedDescription)
                        }
                    }
                    let woken = waiting
                    waiting = []
                    woken.forEach { $0.resume() }
                }
            }
        }
    }

    /// Whether the store took anything from the answer.
    private func receive(_ id: UInt32, _ data: Data?, _ error: Error?) -> Bool {
        let text = core.receive(id: id, answer: data.map { String(decoding: $0, as: UTF8.self) }, failure: error?.localizedDescription)
        guard let taken = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]], !taken.isEmpty else { return false }
        for resource in taken {
            let (kind, path) = (resource["kind"] as? String ?? "", resource["path"] as? String ?? "")
            switch kind {
            case "listing", "comments": project(kind, path)
            case "query":
                project("query", path)
                project("listing", path)
            case "viewState":
                if let held = try? core.heldJson(kind: kind, path: "") { disclosure = OriAPI.disclosure(Data(held.utf8)) }
            default: break
            }
            // An item read answering after a failed query must not clear its failure.
            if let error, ["item", "listing", "query"].contains(kind) {
                failures[path] = OriFailure(message: error.localizedDescription, refused: (error as? OriError)?.status != nil)
            } else if kind == "listing" || kind == "query" {
                failures[path] = nil
            }
        }
        changedHeld()
        return true
    }

    /// Decodes the typed copy of what the store holds for `kind` at `path` when its answer changed since.
    private func project(_ kind: String, _ path: String) {
        let id = "\(kind):\(path)"
        let stamp = (try? core.stamp(kind: kind, path: path)) ?? nil
        guard stamp != stamps[id] else { return }
        stamps[id] = stamp
        let data = ((try? core.heldJson(kind: kind, path: path)) ?? nil).map { Data($0.utf8) }
        func decoded<T: Decodable>(_: T.Type) -> T? {
            guard let data else { return nil }
            do {
                let value = try JSONDecoder().decode(T.self, from: data)
                if faults[id] != nil { faults[id] = nil }
                if kind == "listing", faults["stalled:\(path)"] != nil { faults["stalled:\(path)"] = nil }
                if kind == "listing", faults["read:\(path)"] != nil { faults["read:\(path)"] = nil }
                return value
            } catch {
                let message = "Couldn't read the \(kind) of \(path): \((error as? DecodingError)?.brief ?? "\(error)")"
                fault(id, message, path: path)
                banner = message
                return nil
            }
        }
        switch kind {
        case "listing": listings[path] = decoded(OriListing.self)
        case "query": queries[path] = decoded(OriQuery.self)
        case "comments": commentPages[path] = decoded(OriCommentPage.self)
        default: break
        }
        if stamp == nil { stamps[id] = nil }
    }

    private func fault(_ id: String, _ message: String, path: String) {
        faults[id] = message
        Telemetry.shared.log("page not loaded", level: "warn", context: ["path": path, "reason": message, "shown": shownPages])
    }

    func fault(of path: String) -> String? {
        ["listing", "query", "read", "stalled"].lazy.compactMap { self.faults["\($0):\(path)"] }.first ?? source.problems[path]
    }

    /// What the store and the screen have for a page, for `Trace`: a page can be blank with every read answered.
    private func held(_ path: String) -> String {
        let kinds = ["item", "listing", "query", "content"].filter { ((try? core.heldJson(kind: $0, path: path)) ?? nil) != nil }
        let ready = (try? core.ready(page: source.storePage(path, data: rowData()))) == true
        return "the store holds \(kinds.isEmpty ? "nothing" : kinds.joined(separator: ", ")) for it and says it is \(ready ? "ready" : "not ready"), the screen has \(listings[path].map { "a listing of \($0.entries.count)" } ?? "no listing"), \(inFlight) reads in flight"
    }

    /// What a page still blank says (`Trace`), replaced as it changes; nil once it draws.
    func stalled(_ path: String, _ message: String?) {
        guard failures[path] == nil, faults["stalled:\(path)"] != message else { return }
        faults["stalled:\(path)"] = message
    }

    /// Decodes again each typed copy whose answer a prediction, a failed write or a settle changed.
    private func reproject() {
        for id in stamps.keys {
            guard let colon = id.firstIndex(of: ":") else { continue }
            project(String(id[..<colon]), String(id[id.index(after: colon)...]))
        }
        changedHeld()
    }

    private func changedHeld() {
        source.invalidate()
        revision += 1
    }

    func loadHome() async {
        let work = Trace.shared.begin("work", "load favourites")
        defer { Trace.shared.end(work) }
        do {
            try await loadFavourites()
            banner = nil
        } catch where error.isCancellation {
        } catch {
            banner = error.localizedDescription
        }
    }

    /// The settings and the item of each favourite; a favourite whose item is not found keeps its place. A read that a favourites write began or ended during is older than the write, so its answer is dropped.
    private func loadFavourites() async throws {
        let written = favouritesWrites
        let data = try await api.configData()
        guard written == favouritesWrites else { return }
        let config = try JSONDecoder().decode(OriConfig.self, from: data)
        self.config = config
        // The display settings decide how rows show an unread update and a todo's URL (PRE-04).
        try? source.core.setConfig(answer: String(decoding: data, as: UTF8.self))
        source.invalidate()
        let api = self.api
        let loaded = await withTaskGroup(of: (Int, OriItem?).self) { group in
            for (index, path) in config.favourites.enumerated() {
                group.addTask { (index, try? await api.get(path)) }
            }
            var found: [Int: OriItem] = [:]
            for await (index, item) in group { found[index] = item }
            return config.favourites.enumerated().map { Favourite(path: $0.element, item: found[$0.offset]) }
        }
        guard written == favouritesWrites else { return }
        favourites = loaded
    }

    /// Writes the favourites setting, guarded by the order it read.
    func writeFavourites(_ paths: [String], expected: [String]) async throws {
        favouritesWrites += 1
        defer { favouritesWrites += 1 }
        try await api.saveFavourites(paths, expected: expected)
    }

    /// Saves a new order of the favourites, shown at once (WSP-04); a failure shows the saved order again.
    func saveFavourites(_ next: [Favourite], status: String) async {
        let expected = config?.favourites ?? []
        favourites = next
        do {
            try await writeFavourites(next.map(\.path), expected: expected)
            await loadHome()
            Notices.shared.show(status)
        } catch where !error.isCancellation {
            await loadHome()
            banner = "Could not update favourites: \(error.localizedDescription)"
        } catch {}
    }

    func show(_ path: String) { showing[path, default: 0] += 1 }
    func hide(_ path: String) { showing[path] = max(0, (showing[path] ?? 1) - 1) }

    private var shownPages: [String] { showing.filter { $0.value > 0 }.map(\.key) }

    /// Reads what the shown pages wait on, then settles the predictions of finished writes on each page now fresh.
    func loadShown() async {
        await withTaskGroup(of: Void.self) { group in
            for path in shownPages { group.addTask { await self.read(path) } }
        }
        for path in shownPages { try? core.settleFresh(page: source.storePage(path, data: rowData())) }
        reproject()
    }

    /// Counts the refreshes, for a file's page, which reads its file itself.
    @Published private(set) var refreshes = 0

    /// Reads everything shown again: after a write, or when asked.
    func refresh(file: String = #fileID, line: Int = #line) async {
        let work = Trace.shared.begin("work", "refresh asked by \(file.split(separator: "/").last ?? ""):\(line)")
        core.changed()
        await loadShown()
        refreshes += 1
        Trace.shared.end(work, "\(shownPages.count) pages shown")
    }

    /// Reloads when another client has written (ASY-03); the first poll only takes the cursor. The index catching up after a sync asks for a poll at once (`pollNow`), so the ticks only find what has no such push.
    func watch() async {
        while !Task.isCancelled {
            await pollNow()
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private var polling = false
    private var pollFailing = false
    private var pollAgain = false

    /// One poll, and a reload when it says something changed. A request that arrives during a poll makes it run once more.
    func pollNow() async {
        if polling {
            pollAgain = true
            return
        }
        polling = true
        defer { polling = false }
        repeat {
            pollAgain = false
            let poll: (revision: Int, changed: Bool)
            do { poll = try await api.poll(after: cursor) } catch {
                if !pollFailing { Telemetry.shared.log("poll failed: \(error)", level: "warn") }
                pollFailing = true
                return
            }
            pollFailing = false
            let changed = poll.changed && cursor != nil
            cursor = poll.revision
            Fresh.mark("poll answered changed=\(changed)")
            if changed {
                let started = Date()
                await refresh()
                try? await loadFavourites()
                Fresh.mark("refresh done")
                Telemetry.shared.log("pages reloaded", context: ["ms": Int(Date().timeIntervalSince(started) * 1000), "revision": poll.revision, "pages": shownPages])
            }
        } while pollAgain
    }

    /// Asks for live link details every 5 seconds while a shown item has an assignee or a recognised link, as the web does (ASY-04), and reloads what is shown when a session's state moved. With nothing to ask about it asks nothing.
    func watchLive() async {
        while !Task.isCancelled {
            await loadPlugins()
            await refreshLive()
            try? await Task.sleep(for: .seconds(5))
        }
    }

    @Published var liveRevision = 0
    /// The commands plugins add, by id, once my-pc has answered (`loadPlugins`).
    var pluginCommands: [String: PluginCommandSpec] = [:]
    /// `/plugins/commands` as my-pc answered it, which the settings form takes as it is.
    var pluginsJSON = ""

    private func refreshLive() async {
        var shown: [String: LiveDetails] = [:]
        let data = rowData()
        let hosts = shownPages.flatMap { [$0] + data.expandedPaths($0).values }
        for host in hosts {
            let items = (listings[host].map { [$0.directory] + $0.entries.map(\.resolved) } ?? []) + (queries[host]?.items ?? [])
            for item in items {
                if let details = item.liveDetails { shown[item.path] = details } else if item.namesLink { shown[item.path] = .empty }
            }
        }
        guard !shown.isEmpty, let items = try? await api.live(Array(shown.keys)), items.contains(where: { ($0.liveDetails ?? .empty) != shown[$0.path] }) else { return }
        liveRevision += 1
        await refresh()
    }

    // MARK: DisclosureState

    func toggleExpanded(_ key: DisclosureKey) { set(key, disclosure[key] == .expanded ? nil : .expanded) }
    func toggleFolded(_ key: DisclosureKey) { set(key, disclosure[key] == .folded ? nil : .folded) }

    /// Expands a row and waits for the service to keep it.
    func expand(_ key: DisclosureKey) async {
        guard disclosure[key] != .expanded else { return }
        disclosure[key] = .expanded
        await saveDisclosure(key, .expanded, write: guardDisclosure())
    }

    private func set(_ key: DisclosureKey, _ state: DisclosureState?) {
        disclosure[key] = state
        let write = guardDisclosure()
        Task { await saveDisclosure(key, state, write: write) }
    }

    /// Opens a write guarding the shared view state, so a read of it that lands meanwhile does not take the change back.
    private func guardDisclosure() -> UInt64 {
        let write = core.beginWrite()
        try? core.guardResource(write: write, kind: "viewState", path: "")
        return write
    }

    private func saveDisclosure(_ key: DisclosureKey, _ state: DisclosureState?, write: UInt64) async {
        var ok = false
        do {
            try await api.setDisclosure(key, to: state)
            ok = true
        } catch where !error.isCancellation {
            banner = error.localizedDescription
        } catch {}
        try? core.finish(write: write, ok: ok, writtenJson: #"{"paths": []}"#)
        try? core.forget(kind: "viewState", path: "")
        await loadShown()
    }

    // MARK: Todos

    func state(of item: OriItem, todo: TodoRowState? = nil) -> TodoState { predicted[item.path] ?? (todo ?? item.todoRow)?.state ?? .ready }

    /// TDO-03: Complete a todo that is open, Reopen one that is done or closed. A repeating todo shows pending until the service answers, since only it knows the next date (ASY-01).
    func toggle(_ item: OriItem) async {
        let completing = !state(of: item).isFinished
        _ = await predicting(["kind": "complete", "paths": [item.path], "completed": completing], failure: "Could not \(completing ? "complete" : "reopen") \(item.label)") {
            try await self.api.complete(item.path, completed: completing)
        }
    }

    /// The status chooser: Done and reopening go through complete, since a repeating todo advances instead.
    func choose(_ status: TodoState, for item: OriItem) async {
        let current = state(of: item)
        guard status != current else { return }
        let reopening = current.isFinished && status == .ready
        let request: [String: Any] = status == .done || reopening ? ["kind": "complete", "paths": [item.path], "completed": status == .done] : ["kind": "status", "paths": [item.path], "status": status.rawValue]
        _ = await predicting(request, failure: "Could not set \(item.label) to \(status.label)") {
            if status == .done || reopening {
                try await self.api.complete(item.path, completed: status == .done)
            } else {
                try await self.api.setStatus(item.path, to: status)
            }
        }
    }

    /// Runs a mutation as one store write showing what `ori-view` predicts of it (`predict`, ASY-01) until the service answers and the
    /// page reloads: predicted rows and orders at once, affected rows dimmed (ASY-02), removed rows hidden. While it runs, reloads
    /// leave what it predicted alone. A failure takes the prediction back and reports why.
    func predicting(_ request: [String: Any]?, failure: String, _ run: () async throws -> Void) async -> Bool {
        let write = core.beginWrite()
        let shown = request.flatMap { request in
            (try? JSONSerialization.data(withJSONObject: request)).flatMap { try? core.predict(write: write, request: String(decoding: $0, as: UTF8.self)) }
                .flatMap { try? JSONDecoder().decode(Prediction.self, from: Data($0.utf8)) }
        }
        if let shown {
            let states = (try? JSONEncoder().encode(shown.items.map(\.item))).flatMap { try? viewItemStates(items: String(decoding: $0, as: UTF8.self), today: OriAPI.today) }
            let displays = (states.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [[String: Any]] } ?? []).map { ($0["todo"] as? [String: Any])?["display"] as? String }
            for (item, display) in zip(shown.items, displays) { predicted[item.path] = display.flatMap(TodoState.init(rawValue:)) }
            pending.formUnion(shown.items.map(\.path) + shown.pending)
            removing += shown.removals
            reproject()
        }
        var succeeded = false
        do {
            try await run()
            succeeded = true
        } catch where !error.isCancellation {
            banner = "\(failure): \(error.localizedDescription)"
        } catch {}
        try? core.finish(write: write, ok: succeeded, writtenJson: nil)
        // A move or rename remaps the shared view state.
        try? core.forget(kind: "viewState", path: "")
        await loadShown()
        if let shown {
            for path in shown.items.map(\.path) + shown.pending { predicted[path] = nil; pending.remove(path) }
            removing.removeAll { shown.removals.contains($0) }
        }
        return succeeded
    }

    /// What `ori-view` predicted that the screens show outside the rows.
    private struct Prediction: Decodable {
        struct Item: Decodable { let path: String; let item: JSONValue }
        let items: [Item]
        let pending: [String]
        let removals: [String]
    }
}

extension OriItem {
    /// What `ori-store` expects this item's page to read before it has read the item.
    var storeKind: String { entryKind != "directory" ? "file" : hasQuery ? "query" : "directory" }
}

/// One path of the favourites setting and the item it names; a favourite whose item is gone keeps its place, dim and removable (WSP-04).
struct Favourite: Identifiable {
    let path: String
    let item: OriItem?

    var id: String { path }
    var label: String { item?.label ?? (path as NSString).lastPathComponent }
}

private extension DecodingError {
    /// The field that did not decode and why, without Swift's wrapping.
    var brief: String {
        let (keys, why): ([CodingKey], String) = switch self {
        case .keyNotFound(let key, let context): (context.codingPath + [key], "missing")
        case .typeMismatch(_, let context), .valueNotFound(_, let context), .dataCorrupted(let context): (context.codingPath, context.debugDescription)
        @unknown default: ([], "\(self)")
        }
        return "\(keys.map { $0.intValue.map(String.init) ?? $0.stringValue }.joined(separator: ".")): \(why)"
    }
}

extension Error {
    /// A request the view left behind, which is no failure to report.
    var isCancellation: Bool { self is CancellationError || (self as? URLError)?.code == .cancelled }
}
