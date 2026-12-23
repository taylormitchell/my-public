import Foundation
import Network
import UIKit

/// What sync is doing now and has done lately, in memory. The inspect screen draws it, telemetry reports it and Copy all prints it, so the three cannot drift (tools/telemetry README, "Ori iOS sync"). `Workspace` feeds it: `begin` and `finish` around each sync, `observe` every second while one runs (the Rust side's step, from `ori_sync_progress`), `scanned` after each targeted scan.
@MainActor
final class SyncActivity: ObservableObject {
    static let shared = SyncActivity()

    enum State: String {
        case idle, starting, waiting, pulling, planning, publishing, applying, scanning, error, offline
    }

    struct Entry: Identifiable {
        let id = UUID()
        let at: Date
        let kind: String
        let text: String
        var ms: Int?
    }

    struct Flight: Identifiable {
        let id = UUID()
        let method: String
        let key: String
        let ageMs: Int
    }

    @Published private(set) var state = State.idle
    /// What the step is doing, such as "full scan" or "GET changeset 0000030031".
    @Published private(set) var detail: String?
    /// When `state` began.
    @Published private(set) var since = Date()
    @Published private(set) var syncing = false
    @Published private(set) var triggers: [String] = []
    @Published private(set) var flights: [Flight] = []
    @Published private(set) var head: Int?
    @Published private(set) var feedCursor: Int?
    /// Newest first, about the last 50 steps, requests and errors.
    @Published private(set) var entries: [Entry] = []
    /// Newest first, the last 5.
    @Published private(set) var errors: [Entry] = []
    @Published private(set) var offline = false
    @Published private(set) var core = ""

    private static let slowAfter: TimeInterval = 10
    private static let keep = 50
    private var syncStarted = Date()
    private var syncId = ""
    private var slowSent = 0
    private var trace: [(at: Date, state: State, detail: String?)] = []
    private var step = ""
    /// The sync's work in `Trace`.
    var work = 0
    private var window = Window()
    private var offlineSince: Date?
    private let monitor = NWPathMonitor()

    private struct Window {
        var start = Date()
        var syncs = 0
        var errors = 0
        var busyMs = 0
        var maxMs = 0
        var slowestStep = ""
        var slowestStepMs = 0
        var steps: [String: Int] = [:]
        var bytesDown = 0
        var bytesUp = 0
        var changes = 0
        var fullScans = 0
        var targetedScans = 0
        var scanMs = 0
        var requests = 0
        var slow = 0
    }

    private init() {
        monitor.pathUpdateHandler = { path in
            let reachable = path.status == .satisfied
            Task { @MainActor in SyncActivity.shared.path(reachable: reachable) }
        }
        monitor.start(queue: DispatchQueue(label: "ori.sync.path"))
    }

    // MARK: Recording

    /// A sync is about to run.
    func begin(triggers: [String], scan: Bool) {
        syncing = true
        syncStarted = Date()
        syncId = UUID().uuidString.prefix(8).lowercased()
        self.triggers = triggers
        slowSent = 0
        trace = []
        step = ""
        set(.starting, detail: scan ? "full scan wanted" : nil, at: syncStarted)
    }

    /// The Rust side's step (`tide::progress::json()`), once a second while a sync runs. Reports a sync that has been busy over 10 s.
    func observe(_ progress: [String: Any]) {
        let now = Date()
        let step = progress["step"] as? String ?? "idle"
        let since = (progress["sinceMs"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) } ?? now
        let requests = (progress["requests"] as? [[String: Any]] ?? []).map {
            Flight(method: $0["method"] as? String ?? "", key: $0["key"] as? String ?? "", ageMs: max(0, Int(now.timeIntervalSince1970 * 1000 - ($0["startMs"] as? Double ?? 0))))
        }.sorted { $0.ageMs > $1.ageMs }
        flights = requests
        core = "ori-core \(progress["core"] as? String ?? "?"), tide \(progress["tide"] as? String ?? "?")"
        if step != "idle" {
            let oldest = requests.first
            let label = oldest.map { "\($0.method) \($0.key)" }
            let kind = Self.state(for: step)
            let text: String? = step == "scan.full" ? "full scan" : step == "scan.paths" ? "targeted scan" : label
            if step != self.step || kind != state {
                self.step = step
                Trace.shared.step(work, text ?? step)
                set(kind, detail: text, at: max(since, syncStarted))
            } else if detail != text {
                detail = text
            }
        }
        let busy = now.timeIntervalSince(syncStarted)
        let due = slowSent == 0 ? Self.slowAfter : Self.slowAfter + 20 + 40 * Double(slowSent - 1)
        if busy >= due, slowSent < 5 {
            slowSent += 1
            Telemetry.shared.log("sync.slow", level: "warn", context: [
                "syncId": syncId,
                "triggers": triggers,
                "busyMs": Int(busy * 1000),
                "state": state.rawValue,
                "step": step,
                "stepMs": Int(now.timeIntervalSince(max(since, syncStarted)) * 1000),
                "detail": detail ?? NSNull(),
                "requests": requests.prefix(8).map { ["method": $0.method, "key": $0.key, "ageMs": $0.ageMs] },
                "unsent": SyncStatus.current?.unsent.count ?? 0,
                "offline": offline,
            ])
            window.slow += 1
        }
    }

    /// A sync ended. `notable` says the sync's own event was sent, which sends its state transitions with it.
    func finish(reply: [String: Any], triggers: [String], seconds: TimeInterval, head: Int?, cursors: (before: Int, after: Int), notable: Bool) {
        let ms = Int(seconds * 1000)
        let error = reply["error"] as? String
        if let head { self.head = head }
        if cursors.after >= 0 { feedCursor = cursors.after }
        flights = []
        syncing = false
        let phases = (reply["phases"] as? [String: Any] ?? [:]).compactMapValues { ($0 as? Double).map { Int($0) } ?? $0 as? Int }
        let sync = reply["sync"] as? [String: Any] ?? [:]
        let down = sync["bytesDown"] as? Int ?? 0
        let up = sync["bytesUp"] as? Int ?? 0
        let changes = (sync["written"] as? Int ?? 0) + (sync["deleted"] as? Int ?? 0) + (sync["changes"] as? Int ?? 0)
        let scan = reply["scan"] as? [String: Any]

        let moved = cursors.before != cursors.after ? ", feed \(cursors.before) to \(cursors.after)" : ""
        let split = phases.filter { $0.value >= 50 }.sorted { $0.value > $1.value }.map { "\($0.key) \(Self.seconds($0.value))" }.joined(separator: ", ")
        let summary = error.map { "failed: \($0)" } ?? "changeset \(head ?? 0), \(sync["written"] as? Int ?? 0) written, \(sync["deleted"] as? Int ?? 0) deleted, \(sync["changes"] as? Int ?? 0) published\(moved)"
        record(Entry(at: Date(), kind: error == nil ? "sync" : "error", text: "\(triggers.joined(separator: "+")) \(summary)\(split.isEmpty ? "" : " [\(split)]")", ms: ms))
        if let scan, let kind = scan["kind"] as? String {
            let scanMs = Int(scan["ms"] as? Double ?? 0)
            record(Entry(at: Date(), kind: "scan", text: "\(kind) scan, \(scan["files"] as? Int ?? 0) files, \(scan["changed"] as? Int ?? 0) changed, \(scan["removed"] as? Int ?? 0) removed", ms: scanMs))
            window.scanMs += scanMs
            if kind == "full" { window.fullScans += 1 } else { window.targetedScans += 1 }
            if kind == "full" || scanMs >= 1000 {
                Telemetry.shared.log("sync.scan", level: scanMs >= 10_000 ? "warn" : "info", context: ["syncId": syncId, "kind": kind, "ms": scanMs, "files": scan["files"] as? Int ?? 0, "changed": scan["changed"] as? Int ?? 0, "removed": scan["removed"] as? Int ?? 0, "triggers": triggers])
            }
        }
        let requests = reply["requests"] as? [[Any]] ?? []
        window.requests += requests.count
        for request in requests {
            let took = (request.count > 3 ? (request[3] as? Double ?? Double(request[3] as? Int ?? 0)) : 0)
            if took >= 1000 {
                record(Entry(at: Date(), kind: "request", text: "\(request.first as? String ?? "") \(request.count > 1 ? request[1] as? String ?? "" : ""), \(request.count > 4 ? request[4] as? Int ?? 0 : 0) bytes", ms: Int(took)))
            }
        }

        window.syncs += 1
        window.busyMs += ms
        window.bytesDown += down
        window.bytesUp += up
        window.changes += changes
        if error != nil { window.errors += 1 }
        if ms > window.maxMs { window.maxMs = ms }
        for (name, spent) in phases {
            window.steps[name, default: 0] += spent
            if spent > window.slowestStepMs { (window.slowestStep, window.slowestStepMs) = (name, spent) }
        }

        if error != nil {
            recordError(Entry(at: Date(), kind: "error", text: error ?? "", ms: ms))
        }
        let ended: State = offline ? .offline : error == nil ? .idle : .error
        if notable || error != nil || ms >= 3000 { sendTrace(ended: ended, ms: ms, error: error) }
        set(ended, detail: error, at: Date())
        if Date().timeIntervalSince(window.start) >= 60 { sendSummary() }
    }

    /// The app's own targeted scan after a write (`ori_scan`).
    nonisolated static func scanned(paths: Int, ms: Int, ok: Bool) {
        Task { @MainActor in shared.targetedScan(paths: paths, ms: ms, ok: ok) }
    }

    private func targetedScan(paths: Int, ms: Int, ok: Bool) {
        window.targetedScans += 1
        window.scanMs += ms
        if !ok || ms >= 1000 {
            record(Entry(at: Date(), kind: "scan", text: "targeted scan, \(paths) paths\(ok ? "" : ", lost the lock or failed")", ms: ms))
            Telemetry.shared.log("sync.scan", level: ok ? "info" : "warn", context: ["kind": "paths", "ms": ms, "files": paths, "ok": ok])
        }
    }

    /// The watchdog cancelled a sync that stopped answering.
    func watchdog(idleSeconds: Int, returned: Bool) {
        let entry = Entry(at: Date(), kind: "error", text: "watchdog: no answer from the store for \(idleSeconds) s, \(returned ? "cancelled" : "left running")", ms: nil)
        recordError(entry)
    }

    /// Sends the open minute and the buffered events, as the app leaves the front.
    func flush() {
        if window.syncs > 0 || window.slow > 0 || window.targetedScans > 0 { sendSummary() }
    }

    // MARK: Network

    private func path(reachable: Bool) {
        if !reachable, !offline {
            offline = true
            offlineSince = Date()
            if !syncing { set(.offline, detail: "no network", at: Date()) }
            Telemetry.shared.log("sync.offline", level: "warn", context: ["state": state.rawValue, "buffered": Telemetry.shared.buffered, "unsent": SyncStatus.current?.unsent.count ?? 0])
        } else if reachable, offline {
            offline = false
            let was = offlineSince.map { Int(Date().timeIntervalSince($0) * 1000) } ?? 0
            offlineSince = nil
            if !syncing { set(.idle, detail: nil, at: Date()) }
            Telemetry.shared.log("sync.online", context: ["offlineMs": was, "buffered": Telemetry.shared.buffered])
            Task { await Telemetry.shared.flush() }
        }
    }

    // MARK: State

    private static func state(for step: String) -> State {
        switch step {
        case "open": .starting
        case "lock": .waiting
        case "pull": .pulling
        case "plan": .planning
        case "publish": .publishing
        case "apply": .applying
        case "scan.full", "scan.paths": .scanning
        default: .idle
        }
    }

    private func set(_ new: State, detail: String?, at: Date) {
        if new != state || syncing { trace.append((at, new, detail)) }
        if new != state { since = at }
        state = new
        self.detail = detail
    }

    private func record(_ entry: Entry) {
        entries.insert(entry, at: 0)
        if entries.count > Self.keep { entries.removeLast(entries.count - Self.keep) }
    }

    private func recordError(_ entry: Entry) {
        errors.insert(entry, at: 0)
        if errors.count > 5 { errors.removeLast(errors.count - 5) }
    }

    // MARK: Telemetry

    /// A sync's state transitions, one event each with the time it happened, sent only for a sync worth reading about.
    private func sendTrace(ended: State, ms: Int, error: String?) {
        var previous: (at: Date, state: State)?
        for item in trace {
            if let previous, previous.state == item.state { continue }
            Telemetry.shared.log("sync.state", at: item.at, context: [
                "syncId": syncId,
                "from": previous.map { $0.state.rawValue as Any } ?? "idle",
                "to": item.state.rawValue,
                "fromMs": previous.map { Int(item.at.timeIntervalSince($0.at) * 1000) as Any } ?? NSNull(),
                "detail": item.detail ?? NSNull(),
                "triggers": triggers,
            ])
            previous = (item.at, item.state)
        }
        Telemetry.shared.log("sync.state", at: Date(), context: [
            "syncId": syncId,
            "from": previous.map { $0.state.rawValue as Any } ?? "idle",
            "to": ended.rawValue,
            "fromMs": previous.map { Int(Date().timeIntervalSince($0.at) * 1000) as Any } ?? NSNull(),
            "totalMs": ms,
            "detail": error.map { $0 as Any } ?? NSNull(),
            "triggers": triggers,
        ])
    }

    /// One line a minute for the syncs that ran in it: time busy, time in each step, bytes, scans, errors and the slowest step.
    private func sendSummary() {
        let now = Date()
        var context: [String: Any] = [
            "windowStart": ISO8601DateFormatter.string(from: window.start, timeZone: .gmt, formatOptions: [.withInternetDateTime, .withFractionalSeconds]),
            "windowSec": Int(now.timeIntervalSince(window.start)),
            "syncs": window.syncs,
            "errors": window.errors,
            "busyMs": window.busyMs,
            "maxMs": window.maxMs,
            "stepMs": window.steps,
            "slowestStep": window.slowestStep,
            "slowestStepMs": window.slowestStepMs,
            "changes": window.changes,
            "bytesDown": window.bytesDown,
            "bytesUp": window.bytesUp,
            "fullScans": window.fullScans,
            "targetedScans": window.targetedScans,
            "scanMs": window.scanMs,
            "r2Requests": window.requests,
            "slowEvents": window.slow,
        ]
        context["offline"] = offline
        Telemetry.shared.log("sync.summary", context: context)
        window = Window()
    }

    // MARK: Reading

    struct Section: Identifiable {
        let title: String
        let rows: [(label: String, value: String)]
        var id: String { title }
    }

    /// What the inspect screen draws and Copy all prints.
    func sections(status: SyncStatus, workspace: URL, device: String) -> [Section] {
        let now = Date()
        let info = Bundle.main.infoDictionary
        let version = "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
        let clock = Date.FormatStyle(date: .omitted, time: .standard)
        func ago(_ date: Date) -> String { Self.duration(now.timeIntervalSince(date)) + " ago" }
        var now_: [(label: String, value: String)] = [
            ("State", "\(state.rawValue)\(detail.map { " (\($0))" } ?? ""), for \(Self.duration(now.timeIntervalSince(since)))"),
            ("Sync running", syncing ? "\(Self.duration(now.timeIntervalSince(syncStarted))), triggers: \(triggers.joined(separator: ", "))" : "no"),
            ("Status line", status.text),
            ("Last success", status.lastSynced.map(ago) ?? "never"),
            ("Pending local changes", "\(status.unsent.count)\(status.unsent.values.min().map { ", oldest \(ago($0))" } ?? "")"),
            ("Changeset", head.map(String.init) ?? "unknown"),
            ("Feed cursor", feedCursor.map(String.init) ?? "unknown"),
            ("Network", offline ? "offline since \(offlineSince.map(ago) ?? "?")" : "reachable"),
            ("Telemetry buffered", "\(Telemetry.shared.buffered)"),
            ("In flight", flights.isEmpty ? "none" : flights.prefix(8).map { "\($0.method) \($0.key) \(Self.duration(Double($0.ageMs) / 1000))" }.joined(separator: "; ")),
        ]
        now_.append(("Last errors", errors.isEmpty ? "none" : errors.map { "\($0.at.formatted(clock)) \($0.text)" }.joined(separator: "\n")))
        return [
            Section(title: "Sync now", rows: now_),
            Section(title: "Where", rows: [
                ("Store", "R2 bucket taylors-assets, prefix tide/, workspace my"),
                ("Tide device", device),
                ("Replica", workspace.path),
                ("Telemetry", "https://ori.taylors.tech/api/telemetry/events"),
                ("Phone", "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion), \(UIDevice.current.identifierForVendor?.uuidString ?? "unknown")"),
            ]),
            Section(title: "Versions", rows: [("App", version), ("Core", core.isEmpty ? "unknown until a sync has run" : core)]),
            Section(title: "Activity, newest first", rows: entries.map { ("\($0.at.formatted(clock)) \($0.kind)\($0.ms.map { " \(Self.seconds($0))" } ?? "")", $0.text) }),
        ]
    }

    func report(status: SyncStatus, workspace: URL, device: String) -> String {
        var lines = ["Ori iOS sync report, \(ISO8601DateFormatter().string(from: Date()))"]
        for section in sections(status: status, workspace: workspace, device: device) {
            lines += ["", section.title]
            lines += section.rows.map { "- \($0.label): \($0.value)" }
        }
        return lines.joined(separator: "\n")
    }

    static func seconds(_ ms: Int) -> String {
        ms < 1000 ? "\(ms) ms" : String(format: "%.1f s", Double(ms) / 1000)
    }

    static func duration(_ seconds: TimeInterval) -> String {
        switch seconds {
        case ..<1: "under 1 s"
        case ..<90: "\(Int(seconds)) s"
        case ..<5400: "\(Int(seconds / 60)) min"
        default: "\(Int(seconds / 3600)) h"
        }
    }
}
