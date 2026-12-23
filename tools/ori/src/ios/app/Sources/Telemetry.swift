import Foundation
import UIKit

/// Sends what the app records to the shared telemetry database on my-server (app `ori`, runtime `ios`): events (`log`) and the steps `Trace` notes, which leave together as one `trace` event per batch. It posts over the tailnet through app-server's path routing, which needs no token.
///
/// Everything is appended to a journal file as it happens, so a crash loses nothing; the next launch sends what the last one left, under the build that wrote it. A batch is sealed into a file of its own in the outbox and deleted once the server has it. The journal, the outbox and the requests use one GCD queue and none of Swift's cooperative threads, so what holds the app's own work cannot hold the report of it.
final class Telemetry: @unchecked Sendable {
    static let shared = Telemetry()

    /// Off in UI tests, which reach nothing outside their run, unless `-oriTelemetryURL` names a server for them.
    static let enabled = !TestMode.enabled || UserDefaults.standard.string(forKey: "oriTelemetryURL") != nil

    private static let url = URL(string: UserDefaults.standard.string(forKey: "oriTelemetryURL") ?? "https://ori.taylors.tech/api/telemetry/events")!
    private static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("telemetry", isDirectory: true)
    private static let journalFile = folder.appendingPathComponent("journal.jsonl")
    private static let outbox = folder.appendingPathComponent("outbox", isDirectory: true)
    #if targetEnvironment(simulator)
    private static let env = "simulator"
    #else
    private static let env = "production"
    #endif
    /// Batches kept while the server cannot be reached; past either limit the oldest go.
    private static let keepFiles = 400
    private static let keepBytes = 4_000_000

    let release = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
    /// Names this run of the app in every event.
    let run = UUID().uuidString.prefix(8).lowercased()
    private let machine = "iPhone \(ProcessInfo.processInfo.operatingSystemVersionString)"
    /// Stays the same across iOS updates, unlike `machine`, so the stale-sync monitor can tell devices apart.
    private let deviceId = UIDevice.current.identifierForVendor?.uuidString ?? "unknown"
    let began = Date()

    let queue = DispatchQueue(label: "org.taylormitchell.ori.telemetry", qos: .userInitiated)
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        return URLSession(configuration: configuration)
    }()

    // Used on `queue` only.
    private var journal: FileHandle?
    private var events: [[String: Any]] = []
    private var steps: [[Any]] = []
    private var flushAt: Date?
    private var sending = false
    private var retryAt = Date.distantPast
    private var failures = 0
    private var sealed = 0
    /// The outbox's files, oldest first, so the folder is read only at launch.
    private var batches: [(file: URL, bytes: Int)] = []
    private var whenSent: [() -> Void] = []
    private(set) var sentBytes = 0

    private let lock = NSLock()
    private var waiting = 0

    /// What is not sent yet, as the diagnostics screen shows it: events not sealed, and sealed batches.
    var buffered: Int { lock.withLock { waiting } }

    private init() {
        guard Self.enabled else { return }
        queue.async { [self] in
            try? FileManager.default.createDirectory(at: Self.outbox, withIntermediateDirectories: true)
            batches = Self.stored()
            recover()
            openJournal()
            send()
        }
    }

    func log(_ message: String, level: String = "info", at: Date = Date(), context: [String: Any] = [:]) {
        guard Self.enabled else { return }
        let event = event(message, id: UUID().uuidString, level: level, at: at, context: context)
        queue.async { [self] in
            events.append(event)
            append(event)
            flush(within: 3)
        }
    }

    /// Adds a step to the open batch: its number in this run, ms since the run began, a kind and a line of text.
    func step(_ step: [Any], urgent: Bool) {
        guard Self.enabled else { return }
        queue.async { [self] in
            steps.append(step)
            append(step)
            flush(within: urgent ? 3 : 30)
            if steps.count >= 500 { seal() }
        }
    }

    /// Sends what is pending under a background task, so it leaves before iOS suspends the app.
    @MainActor
    func flushInBackground() {
        var task = UIBackgroundTaskIdentifier.invalid
        let end = {
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "telemetry", expirationHandler: end)
        flush { DispatchQueue.main.async(execute: end) }
    }

    func flush() async {
        await withCheckedContinuation { continuation in flush { continuation.resume() } }
    }

    /// Sends what is pending now; `done` runs once it has left or failed to.
    private func flush(_ done: @escaping () -> Void) {
        guard Self.enabled else { return done() }
        queue.async { [self] in
            whenSent.append(done)
            seal()
            retryAt = .distantPast
            send()
        }
    }

    /// Called on `queue` once a second while the app runs (`Trace`).
    func tick() {
        guard Self.enabled else { return }
        if let flushAt, Date() >= flushAt { seal() }
        send()
    }

    /// The network came back.
    func retry() {
        queue.async { [self] in
            retryAt = .distantPast
            send()
        }
    }

    // MARK: Batches

    private func event(_ message: String, id: String, level: String, at: Date, context: [String: Any]) -> [String: Any] {
        [
            "id": id,
            "occurredAt": ISO8601DateFormatter.string(from: at, timeZone: .gmt, formatOptions: [.withInternetDateTime, .withFractionalSeconds]),
            "level": level,
            "kind": "log",
            "message": String(message.prefix(4000)),
            "logger": message == "trace" ? "trace" : "fresh",
            "context": context.merging(["deviceId": deviceId, "device": Workspace.device, "run": context["run"] ?? run]) { mine, _ in mine },
            "device": ["machine": machine],
        ]
    }

    private func flush(within seconds: TimeInterval) {
        let at = Date().addingTimeInterval(seconds)
        if flushAt.map({ at < $0 }) ?? true { flushAt = at }
        count()
    }

    /// The first step's number names the batch, so one sent twice (a crash between sealing and clearing the journal) is stored once.
    private func body(events: [[String: Any]], steps: [[Any]], run: String, began: Date, release: String) -> Data? {
        var events = events
        if let first = steps.first, let number = first[0] as? Int, let start = first[1] as? Int {
            let lines = steps.map { step -> [Any] in [step[0], (step[1] as? Int ?? start) - start, step[2], step[3]] }
            events.append(event("trace", id: "\(run)-\(number)", level: "info", at: began.addingTimeInterval(Double(start) / 1000), context: ["run": run, "lines": lines]))
        }
        guard !events.isEmpty else { return nil }
        return try? JSONSerialization.data(withJSONObject: ["source": ["app": "ori", "env": Self.env, "runtime": "ios", "release": release], "events": events])
    }

    private func seal() {
        flushAt = nil
        guard let data = body(events: events, steps: steps, run: run, began: began, release: release) else { return }
        store(data)
        events = []
        steps = []
        openJournal()
        count()
    }

    private func store(_ data: Data) {
        sealed += 1
        let file = Self.outbox.appendingPathComponent(String(format: "%013ld-%06ld.json", Int(Date().timeIntervalSince1970 * 1000), sealed))
        guard (try? data.write(to: file, options: .atomic)) != nil else { return }
        batches.append((file, data.count))
        var bytes = batches.reduce(0) { $0 + $1.bytes }
        var dropped = 0
        while batches.count > 1, batches.count > Self.keepFiles || bytes > Self.keepBytes {
            let oldest = batches.removeFirst()
            bytes -= oldest.bytes
            try? FileManager.default.removeItem(at: oldest.file)
            dropped += 1
        }
        if dropped > 0 { Trace.shared.note("error", "\(dropped) telemetry batches dropped, the server has been out of reach too long") }
    }

    private static func stored() -> [(file: URL, bytes: Int)] {
        let files = (try? FileManager.default.contentsOfDirectory(at: outbox, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        return files.sorted { $0.lastPathComponent < $1.lastPathComponent }.map { ($0, (try? $0.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0) }
    }

    private func count() {
        let total = events.count + (steps.isEmpty ? 0 : 1) + batches.count
        lock.withLock { waiting = total }
    }

    private func send() {
        guard !sending else { return }
        guard Date() >= retryAt, let file = batches.first?.file else { return finish() }
        guard let data = try? Data(contentsOf: file) else {
            // A file that is gone would hold up every one behind it.
            if !FileManager.default.fileExists(atPath: file.path) { batches.removeFirst() }
            return finish()
        }
        sending = true
        var request = URLRequest(url: Self.url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        session.dataTask(with: request) { [self] _, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            queue.async { [self] in
                sending = false
                // No answer (Tailscale off) and server errors are retried; a batch the server refuses never gets in, so it goes.
                if status == 0 || status >= 500 {
                    failures += 1
                    retryAt = Date().addingTimeInterval(min(300, 30 * pow(2, Double(failures - 1))))
                    return finish()
                }
                if status >= 400 { Trace.shared.note("error", "the server refused a telemetry batch of \(data.count) bytes (\(status))") }
                failures = 0
                sentBytes += data.count
                batches.removeAll { $0.file == file }
                try? FileManager.default.removeItem(at: file)
                count()
                send()
            }
        }.resume()
    }

    private func finish() {
        let done = whenSent
        whenSent = []
        done.forEach { $0() }
    }

    // MARK: Journal

    /// Starts the journal over with a line that says which run and build wrote it.
    private func openJournal() {
        try? journal?.close()
        let header: [String: Any] = ["run": run, "release": release, "began": began.timeIntervalSince1970]
        let data = (try? JSONSerialization.data(withJSONObject: header)) ?? Data()
        FileManager.default.createFile(atPath: Self.journalFile.path, contents: data + Data("\n".utf8))
        journal = try? FileHandle(forWritingTo: Self.journalFile)
        _ = try? journal?.seekToEnd()
    }

    private func append(_ entry: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: entry) else { return }
        try? journal?.write(contentsOf: data + Data("\n".utf8))
    }

    /// Seals what the last run recorded and did not seal, because it crashed or was killed.
    private func recover() {
        guard let data = try? Data(contentsOf: Self.journalFile) else { return }
        let entries = data.split(separator: UInt8(ascii: "\n")).map { try? JSONSerialization.jsonObject(with: Data($0)) }
        guard let header = entries.first as? [String: Any], let run = header["run"] as? String, let began = header["began"] as? Double else { return }
        let events = entries.dropFirst().compactMap { $0 as? [String: Any] }
        let steps = entries.compactMap { $0 as? [Any] }.filter { $0.count == 4 }
        if let body = body(events: events, steps: steps, run: run, began: Date(timeIntervalSince1970: began), release: header["release"] as? String ?? "unknown") { store(body) }
    }
}
