import Foundation
import OriEngine
import WidgetKit

/// Feeds the Today widget (`TodaySnapshot`): after each index catch-up, each engine write, each pass in front and the background refresh, it builds Today's page with a page store of its own, keeps the open todos of its top level in their order, writes them to the App Group and reloads the widget when they changed. It first completes what the widget's Complete button queued.
@MainActor
final class TodayWidgetFeed {
    static let shared = TodayWidgetFeed()

    private var api: OriAPI?
    private var soon: Task<Void, Never>?

    func start(api: OriAPI) {
        self.api = api
        NotificationCenter.default.addObserver(forName: .oriIndexCaughtUp, object: nil, queue: .main) { _ in
            Task { @MainActor in TodayWidgetFeed.shared.refreshSoon() }
        }
        refreshSoon()
    }

    /// A pass a second on, once a burst of triggers has stopped.
    func refreshSoon() {
        guard api != nil else { return }
        soon?.cancel()
        soon = Task {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { await refresh() }
        }
    }

    /// The app hands over the engine in its root's task, which a background refresh can run before.
    private func ready() async -> OriAPI? {
        for _ in 0..<50 where api == nil { try? await Task.sleep(for: .milliseconds(100)) }
        return api
    }

    func refresh() async {
        guard !TestMode.enabled, let api = await ready() else { return }
        let work = ReadTrace.shared.began("widget feed")
        defer { ReadTrace.shared.ended(work) }
        await applyCompletions()
        var waited = 0
        while LocalIndexState.shared.building != nil, waited < 20 {
            try? await Task.sleep(for: .milliseconds(500))
            waited += 1
        }
        guard let rows = await Self.rows(api) else { return }
        let previous = TodaySnapshot.read()
        let snapshot = TodaySnapshot(written: Date(), day: OriAPI.today, rows: rows)
        snapshot.write()
        let stale = previous.map { Date().timeIntervalSince($0.written) > 3_600 } ?? true
        if stale || previous?.rows != rows || previous?.day != snapshot.day { WidgetCenter.shared.reloadAllTimelines() }
    }

    /// Completes the todos the widget queued, through the engine, and tells whether any was. A todo that is gone or already done leaves the queue too.
    @discardableResult
    func applyCompletions() async -> Bool {
        guard !TestMode.enabled, !TodaySnapshot.queuedCompletions().isEmpty, let api = await ready() else { return false }
        var completed = false
        for (path, file) in TodaySnapshot.queuedCompletions() {
            do {
                try await api.complete(path, completed: true)
                completed = true
                Telemetry.shared.log("widget completed")
            } catch {
                Telemetry.shared.log("widget complete failed", level: "warn", context: ["error": error.localizedDescription])
            }
            try? FileManager.default.removeItem(at: file)
        }
        return completed
    }

    /// Today's page as `ori-store` builds it for the Today page, read with a store of its own so the screens' store is untouched; nil while the index cannot answer.
    private static func rows(_ api: OriAPI) async -> [TodaySnapshot.Row]? {
        let source = RowSource()
        var data = RowData()
        data.heldItem = source.item
        let page = source.storePage(TodaySnapshot.page, data: data)
        for _ in 0..<10 {
            guard let text = try? source.core.reads(page: page), let reads = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]] else { return nil }
            if reads.isEmpty { break }
            for read in reads {
                guard let id = read["id"] as? Int, let route = read["route"] as? String, let body = try? JSONSerialization.data(withJSONObject: read["body"] ?? [:]) else { continue }
                guard let answer = try? await api.read(route, body: body) else { return nil }
                _ = source.core.receive(id: UInt32(id), answer: String(decoding: answer, as: UTF8.self), failure: nil)
                let path = (read["body"] as? [String: Any])?["path"] as? String ?? ""
                if route == "/query/get" { data.queries[path] = try? JSONDecoder().decode(OriQuery.self, from: answer) }
                if route == "/list" { data.listings[path] = try? JSONDecoder().decode(OriListing.self, from: answer) }
            }
        }
        let (rows, tree) = source.built(TodaySnapshot.page, data: data)
        return rows.compactMap { raw in
            guard raw["depth"] as? Int == 0, let row = OriRow(raw: raw, data: data), case .item(let item) = row.kind,
                  let todo = item.todo, !todo.state.isFinished else { return nil }
            let overdue = tree.rows[row.id]?.children.compactMap(\.chip).first { $0.kind == "overdue" }
            return TodaySnapshot.Row(path: item.item.path, title: item.item.label, state: todo.state, agent: todo.agentState, overdue: overdue?.text, mark: todo.linkMark)
        }
    }
}
