import Foundation
import OriEngine
import os

/// What the screens show of the local index: a full build or catch-up is running, and until the first one finishes lists are partial.
@MainActor
final class LocalIndexState: ObservableObject {
    static let shared = LocalIndexState()
    @Published private(set) var building: Date?
    @Published private(set) var ready = false
    @Published private(set) var error: String?

    func started(_ at: Date) { building = at }
    func finished(_ message: String?, pending: Bool) {
        if !pending { building = nil }
        ready = true
        error = message
    }
}

/// Ori's Rust engine (`tools/ori/core`) over the replica, as a transport: it answers the routes of the shared route table (`core/ori-host/src/routes.rs`, the table the Bun server's Rust routes come from too) in the server's wire format, so the screens cannot tell it from the server. `RoutingTransport` sends what it does not serve to my-pc or refuses it. The engine keeps its index current after its own writes; after a Tide sync `indexChanged` catches it up from Tide's change feed.
final class RustEngine: OriTransport, @unchecked Sendable {
    let host = "this iPhone"

    private static let log = Logger(subsystem: "org.taylormitchell.ori", category: "rust-engine")

    private let engine: Engine
    private let created = DispatchTime.now()
    private let client = "ori-ios-\(UIDeviceID.value)"
    private let onWrite: ([String]) -> Void
    private let lock = NSLock()
    private var firstReply: Double?
    private var catchingUp = false
    private var catchUpAgain = false

    init(root: URL, onWrite: @escaping ([String]) -> Void) throws {
        engine = try Engine.open(root: root.path)
        self.onWrite = onWrite
    }

    /// Milliseconds from opening the engine to its first reply, once there has been one.
    var openToFirstReply: Double? {
        lock.lock()
        defer { lock.unlock() }
        return firstReply
    }

    /// The route's answer, or nil when the engine does not serve it. `client` names another caller, such as an HTML page, whose writes the screens then see as changes.
    func route(_ operation: String, body: Data, client: String? = nil) async throws -> Data? {
        let engine = engine
        let client = client ?? self.client
        let started = DispatchTime.now()
        let reply: RouteReply?
        // A page's read has work of its own (`OriStore.readLoop`), which these steps belong to; any other call gets its own.
        let reading = Trace.reading.flatMap { Trace.shared.isOpen($0) ? $0 : nil }
        let work = reading ?? Trace.shared.begin("call", Trace.subject(operation, body))
        Trace.shared.step(work, "waiting for a thread")
        do {
            reply = try await Task.detached(priority: .userInitiated) {
                Trace.shared.step(work, "in the engine")
                defer { Trace.shared.step(work, "engine returned") }
                return try engine.route(path: operation, body: String(decoding: body, as: UTF8.self), client: client)
            }.value
        } catch {
            let refused = (error as? EngineError)?.refusal ?? error
            if reading == nil { Trace.shared.end(work, failure: refused.localizedDescription) }
            throw refused
        }
        if reading == nil { Trace.shared.end(work, reply.map { "\(Trace.size($0.body.utf8.count))\($0.changedPaths.isEmpty ? "" : ", wrote \($0.changedPaths.count) paths")" } ?? "not served by the engine") }
        guard let reply else { return nil }
        noteReply()
        Timings.shared.record("rust \(operation)", since: started)
        if !reply.changedPaths.isEmpty { onWrite(reply.changedPaths) }
        return Data(reply.body.utf8)
    }

    func get(_ operation: String) async throws -> Data {
        guard let data = try await route(operation, body: Data("{}".utf8)) else { throw OriError(message: "\(operation) is not served by the Rust engine") }
        return data
    }

    func call(_ operation: String, body: Data) async throws -> Data {
        guard let data = try await route(operation, body: body) else { throw OriError(message: "\(operation) is not served by the Rust engine") }
        return data
    }

    /// Brings the index up to what Tide's feed says changed, and builds it the first time. One at a time; a request that arrives while one runs makes it run once more. `LocalIndexState` tells the screens.
    func indexChanged(feed: @escaping @Sendable (Int) -> String) {
        lock.lock()
        if catchingUp {
            catchUpAgain = true
            lock.unlock()
            return
        }
        catchingUp = true
        lock.unlock()
        let started = Date()
        Task { @MainActor in LocalIndexState.shared.started(started) }
        let engine = engine
        let work = Trace.shared.begin("index", "index catch-up", step: "waiting for a thread")
        Task.detached(priority: .utility) { [self] in
            var failure: String?
            var again = true
            var rounds: [[String: Any]] = []
            while again {
                let checkpoint = (try? JSONSerialization.jsonObject(with: Data(engine.indexCheckpointJson().utf8))) as? [String: Any]
                let cursor = checkpoint?["feedCursor"] as? Int ?? 0
                Trace.shared.step(work, "reading Tide's feed")
                let text = feed(cursor)
                Trace.shared.step(work, "updating the index")
                Fresh.mark("catch-up feed read \(text.count) bytes")
                var changed: Any = NSNull()
                do {
                    let reply = try engine.indexCatchUp(feed: text.isEmpty ? "{}" : text)
                    changed = ((try? JSONSerialization.jsonObject(with: Data(reply.utf8))) as? [String: Any])?["changed"] ?? NSNull()
                } catch { failure = "\(error)" }
                rounds.append(["fromCursor": cursor, "feedBytes": text.count, "changed": changed])
                Fresh.mark("catch-up done")
                lock.lock()
                again = catchUpAgain
                catchUpAgain = false
                if !again { catchingUp = false }
                lock.unlock()
            }
            Trace.shared.end(work, "\(rounds.count) rounds", failure: failure)
            let seconds = Date().timeIntervalSince(started)
            Timings.shared.recordBuild(mode: "rust", seconds: seconds, error: failure)
            var context: [String: Any] = ["ms": Int(seconds * 1000), "rounds": rounds]
            if let failure { context["error"] = failure }
            Telemetry.shared.log(failure.map { "index catch-up failed: \($0)" } ?? "index caught up", level: failure == nil ? "info" : "warn", context: context)
            Task { @MainActor in
                LocalIndexState.shared.finished(failure, pending: false)
                NotificationCenter.default.post(name: .oriIndexCaughtUp, object: nil)
            }
        }
    }

    func rebuildIndex() {
        let engine = engine
        Task { @MainActor in LocalIndexState.shared.started(Date()) }
        Task.detached(priority: .utility) {
            let started = Date()
            var failure: String?
            do { _ = try engine.indexRebuildJson() } catch { failure = "\(error)" }
            engine.publishChange()
            Timings.shared.recordBuild(mode: "rust rebuild", seconds: Date().timeIntervalSince(started), error: failure)
            Task { @MainActor in LocalIndexState.shared.finished(failure, pending: false) }
        }
    }

    private func noteReply() {
        lock.lock()
        if firstReply == nil { firstReply = Double(DispatchTime.now().uptimeNanoseconds - created.uptimeNanoseconds) / 1e6 }
        lock.unlock()
    }
}

private extension EngineError {
    /// What the server answers for the same failure: 404 for a missing item, 400 for a request it refuses, 409 for a stale write, 503 while the index is built.
    var refusal: OriError {
        switch self {
        case .NotFound(let message): return OriError(message: message, status: 404)
        case .Invalid(let message): return OriError(message: message, status: 400)
        case .Io(let message): return OriError(message: message, status: 500)
        case .Unavailable(let message): return OriError(message: message, status: 503)
        case .Conflict(let message): return OriError(message: message, status: 409)
        }
    }
}
