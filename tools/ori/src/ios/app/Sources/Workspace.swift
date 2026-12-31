import Combine
import Foundation
import OriCore
import os
import UIKit

/// UI-test mode, chosen by `-oriTestWorkspace <run directory>` (made by `bun run ios:test`, under `/tmp/ori-ios-e2e/`): the replica, Tide's state and a folder store all live in that directory, so a test never reaches R2, the real workspace or my-pc.
enum TestMode {
    static let directory: URL? = UserDefaults.standard.string(forKey: "oriTestWorkspace").map { path in
        precondition(path.contains("/ori-ios-e2e/"), "-oriTestWorkspace must name a run directory under /tmp/ori-ios-e2e/")
        return URL(fileURLWithPath: path, isDirectory: true)
    }
    static var enabled: Bool { directory != nil }
    /// Where the service on my-pc sits in test mode: nothing listens here, so a launch without `-oriURL` (the test server) cannot reach my-pc.
    static let unreachableBase = "http://127.0.0.1:9/api"
}

/// What the last sync did, for the few views that show it. It sits apart from `Workspace`, which the app and the stack observe, so the 15-second timer's syncs rebuild only these views: building the open page again collapses a submenu open in its View Options.
@MainActor
final class SyncStatus: ObservableObject {
    @Published fileprivate(set) var syncing = false
    @Published fileprivate(set) var text = "Not synced yet"
    /// When a sync last ended without an error; nil until the first.
    @Published fileprivate(set) var lastSynced = UserDefaults.standard.object(forKey: "lastSyncedAt") as? Date {
        didSet { UserDefaults.standard.set(lastSynced, forKey: "lastSyncedAt") }
    }
    /// The paths Ori wrote here that no sync has published yet, with when each was first written.
    @Published fileprivate(set) var unsent = (UserDefaults.standard.dictionary(forKey: "unsentWrites") as? [String: Date]) ?? [:] {
        didSet { UserDefaults.standard.set(unsent, forKey: "unsentWrites") }
    }
    /// Why the last sync failed; nil after one that did not.
    @Published fileprivate(set) var failure: String?
    /// When the sync running now started.
    @Published fileprivate(set) var started = Date.distantPast

    private(set) static weak var current: SyncStatus?
    init() { Self.current = self }

    static let staleAfter: TimeInterval = 3 * 3600
    static let unsentAfter: TimeInterval = 15 * 60

    /// What Home says while this phone's copy may be behind (WSP-11): no completed sync for `staleAfter`, or a change not sent for `unsentAfter`. Nil while sync is healthy.
    func warning(at now: Date) -> (title: String, detail: String?)? {
        let synced = lastSynced.map { "Last synced \(Self.ago(now.timeIntervalSince($0)))" }
        if let oldest = unsent.values.min(), now.timeIntervalSince(oldest) >= Self.unsentAfter {
            return (unsent.count == 1 ? "1 change not sent" : "\(unsent.count) changes not sent", synced)
        }
        if let lastSynced, now.timeIntervalSince(lastSynced) >= Self.staleAfter, let synced { return (synced, nil) }
        return nil
    }

    /// The sync health every sync, foreground and background event carries, for the stale-sync monitor in observe.
    var telemetry: [String: Any] {
        [
            "unsent": unsent.count,
            "unsentAgeMs": unsent.values.min().map { Int(Date().timeIntervalSince($0) * 1000) as Any } ?? NSNull(),
            "lastSyncedAt": lastSynced.map { Int($0.timeIntervalSince1970 * 1000) as Any } ?? NSNull(),
        ]
    }

    private static func ago(_ seconds: TimeInterval) -> String {
        switch seconds {
        case ..<3600: "\(max(1, Int(seconds / 60))) min ago"
        case ..<(48 * 3600): "\(Int(seconds / 3600)) h ago"
        default: "\(Int(seconds / 86400)) days ago"
        }
    }
}

// The replica of ~/my on this phone: a Tide device that syncs both ways, so what Ori writes here reaches the other devices and what they write reaches Ori.
@MainActor
final class Workspace: ObservableObject {
    private(set) var syncing = false { didSet { status.syncing = syncing } }
    let status = SyncStatus()
    let activity = SyncActivity.shared
    /// Sends after each sync that changed the replica.
    let changed = PassthroughSubject<Void, Never>()
    /// Whether this phone can sign R2 requests; with the shared key as the fallback (`SyncToken.current`) it always can. Test mode needs no key, since it syncs with a folder store.
    @Published private(set) var tokenSet = true
    /// Whether this phone has its own R2 token, rather than the shared key.
    @Published private(set) var ownToken = SyncToken.stored != nil

    /// Called after each sync (or once it is set, for a sync that finished before) with whether the replica changed (Tide's change journal moved), so the local Ori index can catch up.
    var onSynced: (@MainActor (Bool) -> Void)? {
        didSet {
            guard let onSynced, let moved = missed else { return }
            missed = nil
            onSynced(moved)
        }
    }
    private var missed: Bool?
    private var syncAgain = false
    /// Callers whose sync joined the one running; they return when it ends.
    private var joined: [CheckedContinuation<Void, Never>] = []
    private var scanWanted = false
    private var scanScheduled = false
    private var lastScan = Date(timeIntervalSince1970: UserDefaults.standard.object(forKey: "lastFullScan") as? Double ?? Date().timeIntervalSince1970) {
        didSet { UserDefaults.standard.set(lastScan.timeIntervalSince1970, forKey: "lastFullScan") }
    }
    /// Everything Ori writes here reaches Tide through a targeted scan, so the full scan is only a safety net. On the phone it took 28 to 47 s, with every other sync waiting behind it (Dec 20).
    private static let scanEvery: TimeInterval = 24 * 3600
    private var syncStarted = Date.distantPast
    private var triggers: Set<String> = []
    private var lastHead: Int?
    private var lastProblems: [String] = []
    /// A sync whose store has not answered for this long is stuck: the watchdog cancels it and syncs again.
    private static let stuckAfter: TimeInterval = 60
    /// How long a cancelled sync has to return; past it, it is left running and the sync ends as failed.
    private static let cancelGrace: TimeInterval = 40
    private static let scanFailed = OSAllocatedUnfairLock(initialState: false)

    private static let support = TestMode.directory?.appendingPathComponent("app", isDirectory: true) ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    nonisolated static var replicaRoot: URL { support.appendingPathComponent("my", isDirectory: true) }

    let root = Workspace.replicaRoot

    init() {
        #if targetEnvironment(simulator)
        if !TestMode.enabled { Self.seedFromSnapshot() }
        #endif
        UserDefaults.standard.set(lastScan.timeIntervalSince1970, forKey: "lastFullScan")
        if let last = UserDefaults.standard.string(forKey: "lastStatus") {
            status.text = last
        }
        Task { await sync("launch") }
    }

    /// Stores the token from an `ori://sync-token` link and syncs with it; false when the link is not one.
    func setToken(link: String) -> Bool {
        guard let token = SyncToken(link: link), token.save() else { return false }
        ownToken = true
        Telemetry.shared.log("sync token set")
        Task { await sync("token", scan: true) }
        return true
    }

    func removeToken() {
        SyncToken.remove()
        ownToken = false
    }

    private static let notSetUp = "Sync is not set up: add this iPhone's token"

    /// Ori wrote `paths` here; they count as unsent until a sync that started after the write ends without an error.
    func wrote(_ paths: [String]) {
        let now = Date()
        for path in paths where status.unsent[path] == nil { status.unsent[path] = now }
    }

    #if targetEnvironment(simulator)
    /// The UI test runner reinstalls the app, which wipes its data, so an empty install starts from a snapshot of a synced replica and its Tide state in /tmp/ori-sim-snapshot (`my/` and `tide-state/`) when there is one, instead of pulling 440 MB again.
    private static func seedFromSnapshot() {
        let files = FileManager.default
        let snapshot = URL(fileURLWithPath: "/tmp/ori-sim-snapshot")
        guard files.fileExists(atPath: snapshot.appendingPathComponent("my").path), !files.fileExists(atPath: replicaRoot.path) else { return }
        try? files.createDirectory(at: support, withIntermediateDirectories: true)
        try? files.copyItem(at: snapshot.appendingPathComponent("my"), to: replicaRoot)
        try? files.copyItem(at: snapshot.appendingPathComponent("tide-state"), to: support.appendingPathComponent("tide-state", isDirectory: true))
    }
    #endif

    /// A sync asked for while one runs follows it, so a write made meanwhile is published, and its caller waits for it. A sync pulls without walking the whole replica (about a second), so what arrived shows at once; a full scan, which finds files changed behind Tide's back, follows a few seconds later after a targeted scan failed and once a day (it takes 28 to 47 s on the phone, and every sync waits behind it), or at once with `scan`.
    /// It runs under a background task: a sync iOS suspended mid-request when the app left the front stayed "running" until its request timed out with the app in front again, and every sync asked for meanwhile, the background refresh's too, only joined it, so a phone opened for a few seconds at a time went a day without pulling or publishing.
    func sync(_ trigger: String, scan: Bool = false) async {
        if scan { scanWanted = true }
        triggers.insert(trigger)
        guard !syncing else {
            syncAgain = true
            await withCheckedContinuation { joined.append($0) }
            return
        }
        guard tokenSet else { status.text = Self.notSetUp; status.failure = Self.notSetUp; return }
        syncing = true
        holdBackgroundTask()
        defer { endBackgroundTask() }
        var retried = false
        repeat {
            syncAgain = false
            let scanning = scanWanted || UserDefaults.standard.bool(forKey: "oriFullScan")
            scanWanted = false
            let cause = triggers.sorted()
            triggers = []
            if scanning { Self.scanFailed.withLock { $0 = false } }
            status.text = "Syncing…"
            syncStarted = Date()
            status.started = syncStarted
            activity.begin(triggers: cause, scan: scanning)
            let paths = Array(status.unsent.keys)
            Fresh.mark("sync start scan=\(scanning)")
            let work = Trace.shared.begin("sync", "sync (\(cause.joined(separator: ", ")))\(scanning ? " with a full scan" : "")", step: "waiting for a thread")
            activity.work = work
            let stall = Self.stall(for: cause)
            let call = Task.detached(priority: .userInitiated) { () -> SyncCall in
                Trace.shared.step(work, "Tide is syncing")
                let before = Self.latestCursor()
                let reply = Self.request(scan: scanning, paths: paths, stall: stall).map(Self.call) ?? ["error": Self.notSetUp]
                return SyncCall(reply: reply, before: before, after: Self.latestCursor())
            }
            let (done, stuck) = await watch(call, triggers: cause)
            let (reply, before, after) = (done.reply, done.before, done.after)
            // The whole account of a sync that moved something, failed or was slow is its own event (`report`).
            Trace.shared.end(work, "changeset \(reply["head"] as? Int ?? -1)", failure: reply["error"] as? String, routine: cause == ["timer"])
            Self.note(arrived: reply["arrived"] as? [String: Any] ?? [:])
            if stuck, !retried {
                retried = true
                syncAgain = true
                triggers.insert("watchdog")
            }
            let moved = after != before
            if scanning || reply["fresh"] as? Bool == true { lastScan = Date() }
            status.failure = reply["error"] as? String
            if status.failure == nil {
                status.lastSynced = Date()
                status.unsent = status.unsent.filter { $0.value >= syncStarted }
            }
            status.text = Self.describe(reply)
            UserDefaults.standard.set(status.text, forKey: "lastStatus")
            Fresh.mark("sync end moved=\(moved) " + String(decoding: (try? JSONSerialization.data(withJSONObject: ["timings": reply["timings"] ?? [:], "requests": reply["requests"] ?? []])) ?? Data(), as: UTF8.self))
            let notable = report(reply, triggers: cause, scanning: scanning, cursors: (before, after))
            activity.finish(reply: reply, triggers: cause, seconds: Date().timeIntervalSince(syncStarted), head: reply["head"] as? Int, cursors: (before, after), notable: notable)
            if moved { changed.send() }
            if let onSynced { onSynced(moved) } else { missed = (missed ?? false) || moved }
        } while syncAgain
        syncing = false
        joined.forEach { $0.resume() }
        joined = []
        // Before the background task ends: a sync that ran after the app left would otherwise log after it is suspended, and the monitor would keep seeing an unsent change until the next open.
        await Telemetry.shared.flush()
        if Self.scanFailed.withLock({ $0 }) || Date().timeIntervalSince(lastScan) > Self.scanEvery { scheduleScan() }
    }

    private struct SyncCall: @unchecked Sendable {
        let reply: [String: Any]
        let before: Int
        let after: Int
    }

    /// Waits for a sync's call. When the store has not answered for `stuckAfter` (a request iOS froze, or one that never ends), it cancels the call, which then fails once its request in flight times out; a call that has still not returned `cancelGrace` later is left running and the sync ends as failed, so a frozen sync never holds up the ones after it. Either way the caller syncs again once.
    /// Only time the app ran counts: a check that comes much later than 5 s means iOS suspended the app, and a sync it froze gets a full minute after the app wakes to answer again. Counting the suspension cancelled every long pull the moment the app came back, so a phone far behind never finished one (Dec 13).
    private func watch(_ call: Task<SyncCall, Never>, triggers: [String]) async -> (SyncCall, stuck: Bool) {
        var running = syncStarted
        var checked = Date()
        while true {
            if let done = await Self.first(call, within: 1) { return (done, false) }
            activity.observe(Self.progress())
            if Date().timeIntervalSince(checked) > 15 { running = Date() }
            checked = Date()
            let answered = Date(timeIntervalSince1970: Double(ori_sync_answered()) / 1000)
            let idle = Date().timeIntervalSince(max(running, answered))
            guard idle >= Self.stuckAfter else { continue }
            ori_cancel_sync()
            Fresh.mark("sync watchdog idle=\(Int(idle))")
            status.failure = "no answer from the store for \(Int(idle)) s"
            let done = await Self.first(call, within: Self.cancelGrace)
            activity.watchdog(idleSeconds: Int(idle), returned: done != nil)
            Telemetry.shared.log("sync watchdog fired", level: "warn", context: [
                "triggers": triggers,
                "ms": Int(Date().timeIntervalSince(syncStarted) * 1000),
                "idleMs": Int(idle * 1000),
                "returned": done != nil,
                "error": (done?.reply["error"] as? String).map { $0 as Any } ?? NSNull(),
            ])
            return (done ?? SyncCall(reply: ["error": "Sync was stuck for \(Int(idle)) s and did not stop"], before: -1, after: -1), true)
        }
    }

    /// The task's value, or nil when it has not finished within `seconds`; the task keeps running either way.
    private static func first<T: Sendable>(_ task: Task<T, Never>, within seconds: TimeInterval) async -> T? {
        await withCheckedContinuation { (continuation: CheckedContinuation<T?, Never>) in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            let resume: @Sendable (T?) -> Void = { value in
                if resumed.withLock({ was in defer { was = true }; return !was }) { continuation.resume(returning: value) }
            }
            Task { resume(await task.value) }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                resume(nil)
            }
        }
    }

    /// `-oriSyncStall <seconds>` in the simulator holds the launch's first sync that long, as a frozen request would, to see the watchdog cancel it; with `-oriSyncStallOn <trigger>` it holds the first sync started by that trigger instead, such as `pull`.
    private static var stalled = false
    private static func stall(for triggers: [String]) -> Int? {
        #if targetEnvironment(simulator)
        let seconds = UserDefaults.standard.integer(forKey: "oriSyncStall")
        guard seconds > 0, !stalled else { return nil }
        if let on = UserDefaults.standard.string(forKey: "oriSyncStallOn"), !triggers.contains(on) { return nil }
        stalled = true
        return seconds
        #else
        return nil
        #endif
    }

    private var backgroundTask = UIBackgroundTaskIdentifier.invalid

    /// A sync that outlived its background task (iOS froze it) gets a new one when the app leaves again, so it can finish.
    func appLeftFront() {
        if syncing { holdBackgroundTask() }
    }

    private func holdBackgroundTask() {
        guard backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "sync") { MainActor.assumeIsolated { self.endBackgroundTask() } }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }

    /// Notes what a sync brought from other devices, and each file it left behind for its size, which the sync itself counts as a success.
    private static func note(arrived: [String: Any]) {
        let changesets = arrived["last"] as? [[String: Any]] ?? []
        for changeset in changesets {
            for file in changeset["large"] as? [[String: Any]] ?? [] {
                Trace.shared.note("error", "sync left \(file["path"] as? String ?? "a file") on the server: at \(Trace.size(file["bytes"] as? Int ?? 0)) it is over this device's \(Trace.size(maxFileBytes)) download limit")
            }
        }
        let named = changesets.filter { ($0["paths"] as? [String] ?? []).contains { !$0.hasPrefix(".ori/") } }
        for changeset in named.suffix(10) {
            let paths = changeset["paths"] as? [String] ?? []
            let left = Set((changeset["large"] as? [[String: Any]] ?? []).compactMap { $0["path"] as? String })
            let named = paths.map { left.contains($0) ? "\($0) (left on the server)" : $0 }
            let more = (changeset["count"] as? Int ?? 0) - paths.count
            Trace.shared.note("sync", "took in changeset \(changeset["seq"] as? Int ?? 0), published by \(changeset["device"] as? String ?? "?") at \(changeset["time"] as? String ?? "?"): \(named.joined(separator: ", "))\(more > 0 ? " and \(more) more" : "")")
        }
    }

    /// Sends one sync to telemetry. The 15-second timer's syncs only when they moved something, failed or were slow, so an idle app in front stays quiet.
    /// Returns whether it sent the sync's event.
    @discardableResult
    private func report(_ reply: [String: Any], triggers: [String], scanning: Bool, cursors: (before: Int, after: Int)) -> Bool {
        let seconds = Date().timeIntervalSince(syncStarted)
        let sync = reply["sync"] as? [String: Any] ?? [:]
        let written = sync["written"] as? Int ?? 0
        let deleted = sync["deleted"] as? Int ?? 0
        let published = sync["changes"] as? Int ?? 0
        let error = reply["error"] as? String
        let head = reply["head"] as? Int
        let problems = (reply["problems"] as? [[String: Any]] ?? []).map { "\($0["path"] as? String ?? ""): \($0["reason"] as? String ?? "")" }
        let problemsMoved = error == nil && problems != lastProblems
        defer {
            if let head { lastHead = head }
            if error == nil { lastProblems = problems }
        }
        let quiet = written + deleted + published == 0 && cursors.before == cursors.after && cursors.before >= 0 && error == nil && seconds < 5 && !problemsMoved
        if triggers == ["timer"], quiet { return false }
        var context: [String: Any] = [
            "triggers": triggers,
            "scan": scanning,
            "ms": Int(seconds * 1000),
            "headBefore": lastHead.map { $0 as Any } ?? NSNull(),
            "head": head.map { $0 as Any } ?? NSNull(),
            "written": written,
            "deleted": deleted,
            "published": published,
            "failed": (sync["failed"] as? [Any])?.count ?? 0,
            "problems": problems.count,
            // The same long list each time says nothing new.
            "problemPaths": problems == lastProblems ? [] : Array(problems.prefix(20)),
            "feedCursorBefore": cursors.before,
            "feedCursorAfter": cursors.after,
            "moved": cursors.after != cursors.before,
            "timings": reply["timings"] ?? [:],
            "steps": reply["phases"] ?? [:],
            "scanInfo": reply["scan"] ?? NSNull(),
            "bytesDown": sync["bytesDown"] as? Int ?? 0,
            "bytesUp": sync["bytesUp"] as? Int ?? 0,
            "r2Requests": (reply["requests"] as? [Any])?.count ?? 0,
            "fresh": reply["fresh"] as? Bool ?? false,
        ]
        context.merge(status.telemetry) { mine, _ in mine }
        if let error { context["error"] = error }
        let summary = error.map { "sync failed: \($0)" } ?? "sync \(triggers.joined(separator: "+")) to changeset \(head ?? 0), \(written) written, \(deleted) deleted, \(published) published"
        Telemetry.shared.log(summary, level: error == nil && (cursors.before >= 0 || reply["fresh"] as? Bool == true) && cursors.after >= 0 ? "info" : "warn", context: context)
        return true
    }

    /// The app came to the front: a sync that started a moment ago (at launch) already has what this one would fetch.
    func syncOnForeground() async {
        if syncing, Date().timeIntervalSince(syncStarted) < 2 { return }
        await sync("foreground")
    }

    private func scheduleScan() {
        guard !scanScheduled else { return }
        scanScheduled = true
        Task {
            try? await Task.sleep(for: .seconds(3))
            scanScheduled = false
            await sync("scan", scan: true)
        }
    }

    /// The Tide device: two-way, named apart in the simulator so it never shares a name with the phone, and with the `oriTideDevice` default (`simctl spawn <sim> defaults write org.taylormitchell.ori oriTideDevice <name>`) a simulator of its own apart from the others. `-oriTideMode follow` pulls only. The SQLite adapter loads the system SQLite, so databases sync as consistent images and restore into live ones.
    nonisolated static var device: String {
        #if targetEnvironment(simulator)
        TestMode.enabled ? "ios-test-app" : UserDefaults.standard.string(forKey: "oriTideDevice") ?? "my-iphone-sim"
        #else
        "my-iphone"
        #endif
    }

    /// The Tide workspace: `my`, or in the simulator a fork named by the `oriTideWorkspace` default (`my.<fork>`), to try something on a copy.
    nonisolated private static var workspace: String {
        #if targetEnvironment(simulator)
        UserDefaults.standard.string(forKey: "oriTideWorkspace") ?? "my"
        #else
        "my"
        #endif
    }

    nonisolated private static let maxFileBytes = 5 * 1024 * 1024

    nonisolated private static func tideConfig() -> [String: Any] {
        let store: [String: Any] = TestMode.directory.map { ["kind": "fs", "dir": $0.appendingPathComponent("store").path] } ?? ["kind": "r2", "bucket": "taylors-assets", "prefix": "tide/"]
        precondition(!TestMode.enabled || store["kind"] as? String == "fs", "UI-test mode must not open the R2 store")
        return [
            "device": device,
            "workspace": TestMode.enabled ? "ori-ios-test" : workspace,
            "mode": UserDefaults.standard.string(forKey: "oriTideMode") ?? "sync",
            "dir": replicaRoot.path,
            "state": support.appendingPathComponent("tide-state", isDirectory: true).path,
            "store": store,
            "watch": false,
            // Ori's index lives here and is written before the first sync, when the workspace's own ignore rules have not arrived; an empty replica that already holds files makes Tide refuse its first sync.
            "ignore": [".ori/cache/"],
            // What the hosts leave out too (tools/tide/config): the camera uploads and album imports are tens of gigabytes, and the phone has no use for the photos database.
            "only": ["/*", "!/sources/", "/sources/*", "!/sources/camera-uploads/", "!/sources/shared-albums/", "!/sources/familyalbum/", "!/sources/instagram-emily/", "!/tools/photos/data/"],
            // Larger new files stay in the bucket (tools/tide/config); the phone has no fetch yet.
            "maxFileBytes": maxFileBytes,
        ]
    }

    /// Nil without a token, outside test mode.
    nonisolated private static func request(scan: Bool = true, paths: [String] = [], stall: Int? = nil) -> String? {
        var env: [String: String] = [:]
        if !TestMode.enabled {
            let token = SyncToken.current
            env = ["TIDE_R2_ACCOUNT_ID": token.account, "TIDE_R2_ACCESS_KEY_ID": token.accessKeyId, "TIDE_R2_SECRET_ACCESS_KEY": token.secretAccessKey]
        }
        var request: [String: Any] = ["config": tideConfig(), "env": env, "scan": scan, "paths": paths]
        if let stall { request["stall"] = stall }
        let data = try! JSONSerialization.data(withJSONObject: request)
        return String(decoding: data, as: UTF8.self)
    }

    /// Tide's change feed, as `tide changes --since <cursor> --json` prints it; empty when the state cannot be read yet, which Ori's feed source treats as a failed feed.
    nonisolated static func changes(since cursor: Int) -> String {
        let data = try! JSONSerialization.data(withJSONObject: ["config": tideConfig(), "cursor": cursor])
        guard let reply = String(decoding: data, as: UTF8.self).withCString({ ori_changes($0) }) else { return "" }
        defer { ori_free(reply) }
        let text = String(cString: reply)
        return text.contains("\"error\"") ? "" : text
    }

    /// Records `paths` in Tide's change journal without syncing, for writes made outside Ori's server. False when Tide could not (a sync holds the state), in which case the next full scan covers them.
    nonisolated static func scan(_ paths: [String]) -> Bool {
        let started = Date()
        let scanned = targetedScan(paths)
        SyncActivity.scanned(paths: paths.count, ms: Int(Date().timeIntervalSince(started) * 1000), ok: scanned)
        return scanned
    }

    nonisolated private static func targetedScan(_ paths: [String]) -> Bool {
        guard let text = Self.request(), var request = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return false }
        request["paths"] = paths
        guard let data = try? JSONSerialization.data(withJSONObject: request), let reply = String(decoding: data, as: UTF8.self).withCString({ ori_scan($0) }) else { return false }
        defer { ori_free(reply) }
        let scanned = !String(cString: reply).contains("\"error\"")
        if !scanned { scanFailed.withLock { $0 = true } }
        return scanned
    }

    /// The Rust side's step and requests in flight, which it keeps readable while a sync runs.
    nonisolated static func progress() -> [String: Any] {
        let reply = ori_sync_progress()
        defer { ori_free(reply) }
        return reply.flatMap { (try? JSONSerialization.jsonObject(with: Data(String(cString: $0).utf8))) as? [String: Any] } ?? [:]
    }

    nonisolated private static func latestCursor() -> Int {
        let reply = (try? JSONSerialization.jsonObject(with: Data(changes(since: 0).utf8))) as? [String: Any]
        return reply?["cursor"] as? Int ?? -1
    }

    nonisolated private static func call(_ request: String) -> [String: Any] {
        guard let reply = request.withCString({ ori_sync($0) }) else { return ["error": "no reply"] }
        defer { ori_free(reply) }
        let data = Data(String(cString: reply).utf8)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? ["error": "bad reply"]
    }

    private static func describe(_ reply: [String: Any]) -> String {
        let time = Date().formatted(date: .omitted, time: .shortened)
        if let error = reply["error"] as? String {
            return "Failed at \(time): \(error)"
        }
        let head = reply["head"] as? Int ?? 0
        let sync = reply["sync"] as? [String: Any] ?? [:]
        let written = sync["written"] as? Int ?? 0
        let deleted = sync["deleted"] as? Int ?? 0
        let failed = (sync["failed"] as? [Any])?.count ?? 0
        var text = "Synced at \(time), changeset \(head)"
        if written + deleted > 0 { text += ", \(written) written, \(deleted) deleted" }
        if let published = sync["changes"] as? Int, published > 0 { text += ", \(published) published" }
        if failed > 0 { text += ", \(failed) failed" }
        return text
    }
}
