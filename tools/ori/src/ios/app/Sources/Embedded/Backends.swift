import SwiftUI

enum OriBackend: String {
    case rust, remote

    /// "This iPhone" once stored `local` and the JavaScript debug option `javascript`; both are the Rust engine now.
    static func migrateStoredChoice() {
        if ["local", "javascript"].contains(UserDefaults.standard.string(forKey: "oriBackend")) { UserDefaults.standard.set(OriBackend.rust.rawValue, forKey: "oriBackend") }
    }

    static var chosen: OriBackend { OriBackend(rawValue: UserDefaults.standard.string(forKey: "oriBackend") ?? "") ?? .rust }
    var runsOnPhone: Bool { self != .remote }
}

extension Notification.Name {
    static let oriIndexCaughtUp = Notification.Name("oriIndexCaughtUp")
    static let oriSessionsHydrated = Notification.Name("oriSessionsHydrated")
}

/// A value made on first use, from any thread.
final class Lazy<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private let make: () -> Value
    private var made: Value?

    init(_ make: @escaping () -> Value) { self.make = make }

    var started: Bool {
        lock.lock()
        defer { lock.unlock() }
        return made != nil
    }

    var value: Value {
        lock.lock()
        defer { lock.unlock() }
        if let made { return made }
        let value = make()
        made = value
        return value
    }
}

/// The places Ori can run for the Ori screens: this phone, with the Rust engine over the Tide replica, or the service on my-pc. Each starts the first time it is used.
@MainActor
final class Backends: ObservableObject {
    private let remote = HTTPTransport()
    private lazy var rustRouting = RoutingTransport(rust: rustEngine, remote: remote)
    private var synced = false

    /// The Rust engine, opened with its index building in the background on first use.
    private(set) lazy var rustEngine: Lazy<RustEngine?> = Lazy { [weak self] in
        guard let engine = try? RustEngine(root: Workspace.replicaRoot, onWrite: { paths in Task { @MainActor in self?.rustWrote(paths) } }) else { return nil }
        engine.indexChanged(feed: { Workspace.changes(since: $0) })
        return engine
    }

    var rust: RustEngine? { rustEngine.value }

    /// The transport the Ori screens use for a backend.
    func transport(_ backend: OriBackend) -> OriTransport {
        switch backend {
        case .rust: rustRouting
        case .remote: remote
        }
    }

    func api(_ backend: OriBackend) -> OriAPI {
        OriAPI(transport: transport(backend))
    }

    /// Set by the app: starts a Tide sync.
    var syncNow: (() -> Void)?
    /// Set by the app: Ori wrote these paths into the replica.
    var wroteLocally: (([String]) -> Void)?
    private var syncSoon: Task<Void, Never>?

    /// A sync finished. The index catches up from Tide's feed when the replica changed, and always after the first sync of a launch, since it may have been left behind while the app was closed.
    func workspaceSynced(changed: Bool) {
        defer { synced = true }
        Fresh.mark("onSynced changed=\(changed) first=\(!synced)")
        guard changed || !synced, OriBackend.chosen == .rust else { return }
        rustEngine.value?.indexChanged(feed: { Workspace.changes(since: $0) })
    }

    /// The Rust engine wrote `paths`. Its own index is current; Tide records them in its change journal now, and the sync that publishes them follows as for any write.
    private func rustWrote(_ paths: [String]) {
        wroteLocally?(paths)
        wrote()
        ReminderNotifications.shared.reschedule()
        TodayWidgetFeed.shared.refreshSoon()
        Task.detached { _ = Workspace.scan(paths) }
    }

    /// Ori wrote into the replica: a sync a few seconds on publishes it, once a burst of writes has stopped.
    private func wrote() {
        syncSoon?.cancel()
        syncSoon = Task {
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { syncNow?() }
        }
    }
}

/// Decides, for each request, which engine answers it: the Rust engine for what the shared route table serves, and my-pc for what needs it. Plugin and link-provider calls, OpenCode's legacy ones and database calls go to my-pc; the engine has no plugins, so the items it returns show their linked things as unavailable, and the live details come from my-pc after the page has loaded.
struct RoutingTransport: OriTransport {
    let rust: Lazy<RustEngine?>
    let remote: HTTPTransport
    private let hydration: SessionHydration

    init(rust: Lazy<RustEngine?>, remote: HTTPTransport) {
        self.rust = rust
        self.remote = remote
        hydration = SessionHydration(remote: HTTPTransport(base: remote.base.absoluteString, timeout: 3))
    }

    /// Plugins and what they reach (OpenCode, GitHub), and databases, which Ori reaches over ssh.
    private static let remotePrefixes = ["/opencode/", "/database/", "/plugins/", "/link/search", "/link/send", "/link/mark-read"]

    var host: String { "this iPhone" }

    func get(_ operation: String) async throws -> Data {
        try await engine().route(operation, body: Data("{}".utf8)) ?? { throw Self.unserved(operation) }()
    }

    func call(_ operation: String, body: Data) async throws -> Data {
        if operation == "/plugins/commands" { return try await hydration.quick(operation, body) }
        if Self.remotePrefixes.contains(where: operation.hasPrefix) { return try await remote.call(operation, body: body) }
        if operation == "/live" { return try await hydration.live(body) }
        guard let data = try await engine().route(operation, body: body) else { throw Self.unserved(operation) }
        return await hydration.apply(data)
    }

    private func engine() throws -> RustEngine {
        guard let engine = rust.value else { throw OriError(message: "Ori could not open the workspace on this iPhone") }
        return engine
    }

    private static func unserved(_ operation: String) -> OriError {
        OriError(message: "\(operation) is not available on this iPhone; switch Ori to my-pc in Workspace Settings")
    }
}

/// Link details for items whose link or assignee a plugin on my-pc knows. Reads answer at once with what my-pc last said, as the server does with `backgroundLiveDetails`, and ask my-pc in the background; while my-pc cannot be reached, nothing is asked and the links stay unavailable.
actor SessionHydration {
    private let remote: HTTPTransport
    private var known: [String: (at: Date, fields: [String: Any])] = [:]
    private var asking: Set<String> = []
    private var silentUntil = Date.distantPast

    init(remote: HTTPTransport) { self.remote = remote }

    func apply(_ data: Data) -> Data {
        guard data.range(of: Data("\"unavailable\":\"unreachable\"".utf8)) != nil,
              let tree = try? JSONSerialization.jsonObject(with: data) else { return data }
        var stale: Set<String> = []
        let patched = patch(tree, &stale)
        ask(stale)
        guard !known.isEmpty, let out = try? JSONSerialization.data(withJSONObject: patched) else { return data }
        return out
    }

    private func patch(_ value: Any, _ stale: inout Set<String>) -> Any {
        if let array = value as? [Any] { return array.map { patch($0, &stale) } }
        guard var item = value as? [String: Any] else { return value }
        if let path = item["path"] as? String, hasSession(item) {
            if let entry = known[path] {
                for (key, field) in entry.fields { item[key] = field }
                if Date().timeIntervalSince(entry.at) > 15 { stale.insert(path) }
            } else {
                stale.insert(path)
            }
        }
        for (key, child) in item where child is [String: Any] || child is [Any] { item[key] = patch(child, &stale) }
        return item
    }

    private func hasSession(_ item: [String: Any]) -> Bool {
        ["link", "assignee"].contains { (item[$0] as? [String: Any])?["details"] is [String: Any] }
    }

    private func ask(_ paths: Set<String>) {
        guard Date() >= silentUntil else { return }
        let wanted = paths.subtracting(asking).prefix(20)
        guard !wanted.isEmpty else { return }
        asking.formUnion(wanted)
        Task {
            for path in wanted { await fetch(path) }
            NotificationCenter.default.post(name: .oriSessionsHydrated, object: nil)
        }
    }

    /// A call to my-pc that gives up quickly and then asks nothing for 30 seconds while my-pc cannot be reached.
    func quick(_ operation: String, _ body: Data) async throws -> Data {
        guard Date() >= silentUntil else { throw OriError(message: "my-pc is not reachable") }
        do {
            return try await remote.call(operation, body: body)
        } catch let error as OriError where error.status != nil {
            throw error
        } catch {
            silentUntil = Date().addingTimeInterval(30)
            throw error
        }
    }

    /// `/live` from my-pc, remembering what it says so the next read of the same items answers with it.
    func live(_ body: Data) async throws -> Data {
        let data = try await quick("/live", body)
        let items = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["items"] as? [[String: Any]] ?? []
        for item in items {
            guard let path = item["path"] as? String else { continue }
            var fields = known[path]?.fields ?? [:]
            for key in ["link", "assignee"] {
                guard let fresh = item[key] as? [String: Any] else { continue }
                if var held = fields[key] as? [String: Any], let details = fresh["details"] {
                    held["details"] = details
                    fields[key] = held
                } else {
                    fields[key] = fresh
                }
            }
            known[path] = (Date(), fields)
        }
        return data
    }

    private func fetch(_ path: String) async {
        defer { asking.remove(path) }
        do {
            let body = try JSONSerialization.data(withJSONObject: ["path": path])
            guard let item = try JSONSerialization.jsonObject(with: await remote.call("/get", body: body)) as? [String: Any] else { return }
            known[path] = (Date(), item.filter { $0.key == "link" || $0.key == "assignee" })
        } catch let error as OriError where error.status != nil {
        } catch {
            silentUntil = Date().addingTimeInterval(30)
        }
    }
}

/// The web shows index states; this is the phone's: a first build or a walk after a sync is running, and lists meanwhile come from what is indexed so far.
struct IndexBanner: View {
    @ObservedObject private var index = LocalIndexState.shared

    var body: some View {
        if let since = index.building {
            TimelineView(.periodic(from: since, by: 0.5)) { context in
                let seconds = Int(context.date.timeIntervalSince(since))
                if seconds >= 2 {
                    Text("Indexing the workspace, \(seconds) s. Lists may be incomplete.")
                        .font(.footnote)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(.regularMaterial, in: Capsule())
                        .accessibilityIdentifier("index-banner")
                }
            }
            .padding(.top, 4)
        }
    }
}
