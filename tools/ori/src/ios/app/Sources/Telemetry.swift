import Foundation
import UIKit

/// Sends the chain from a Tide sync to fresh rows (syncs, index catch-ups, page reloads) to the shared telemetry database on my-server (app `ori`, runtime `ios`), so agents can tell why the phone showed something stale without Taylor copying logs. It posts over the tailnet through app-server's path routing, which needs no token. Events are batched and sent every few seconds and when the app leaves the front. A failed batch (no network, Tailscale off) is kept, saved to disk so a quit app does not lose it, and retried every 30 seconds and with the next one.
final class Telemetry: @unchecked Sendable {
    static let shared = Telemetry()

    private let url = URL(string: "https://ori.taylors.tech/api/telemetry/events")!
    private let release = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
    private let machine = "iPhone \(ProcessInfo.processInfo.operatingSystemVersionString)"
    /// Stays the same across iOS updates, unlike `machine`, so the stale-sync monitor can tell devices apart.
    private let deviceId = UIDevice.current.identifierForVendor?.uuidString ?? "unknown"
    private let lock = NSLock()
    private var pending: [[String: Any]] = []
    private var flushScheduled = false
    private static let capacity = 1000
    private static let queueFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("telemetry-queue.json")

    private init() {
        if !TestMode.enabled, let data = try? Data(contentsOf: Self.queueFile), let saved = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] {
            pending = saved
            Task.detached { [self] in await flush() }
        }
    }

    /// Events waiting to be sent, which grow while the phone cannot reach the store.
    var buffered: Int { lock.withLock { pending.count } }

    func log(_ message: String, level: String = "info", at: Date = Date(), context: [String: Any] = [:]) {
        guard !TestMode.enabled else { return }
        let event = event(message, level: level, at: at, context: context)
        let schedule = lock.withLock {
            pending.append(event)
            if pending.count > Self.capacity { pending.removeFirst(pending.count - Self.capacity) }
            defer { flushScheduled = true }
            return !flushScheduled
        }
        if schedule {
            Task.detached { [self] in
                try? await Task.sleep(for: .seconds(3))
                await flush()
            }
        }
    }

    /// An event as `log` sends it, and the request that sends a batch; `ReadTrace` sends its own.
    func event(_ message: String, level: String = "info", at: Date = Date(), context: [String: Any] = [:]) -> [String: Any] {
        [
            "id": UUID().uuidString,
            "occurredAt": ISO8601DateFormatter.string(from: at, timeZone: .gmt, formatOptions: [.withInternetDateTime, .withFractionalSeconds]),
            "level": level,
            "kind": "log",
            "message": String(message.prefix(4000)),
            "logger": "fresh",
            "context": context.merging(["deviceId": deviceId]) { mine, _ in mine },
            "device": ["machine": machine],
        ]
    }

    func request(_ events: [[String: Any]]) -> URLRequest {
        let body: [String: Any] = ["source": ["app": "ori", "env": "production", "runtime": "ios", "release": release], "events": events]
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        return request
    }

    /// Sends what is pending under a background task, so it leaves before iOS suspends the app.
    @MainActor
    func flushInBackground() {
        let task = UIApplication.shared.beginBackgroundTask(withName: "telemetry")
        Task.detached { [self] in
            await flush()
            await MainActor.run { UIApplication.shared.endBackgroundTask(task) }
        }
    }

    func flush() async {
        let batch = lock.withLock {
            flushScheduled = false
            defer { pending = [] }
            return pending
        }
        guard !batch.isEmpty else { return }
        let status = ((try? await URLSession.shared.data(for: request(batch)))?.1 as? HTTPURLResponse)?.statusCode ?? 0
        // Network failures (Tailscale off) and server errors are kept and retried; a rejected batch is dropped.
        let failed = status == 0 || status >= 500
        let left = lock.withLock { () -> [[String: Any]] in
            if failed { pending = Array((batch + pending).suffix(Self.capacity)) }
            return pending
        }
        if left.isEmpty {
            try? FileManager.default.removeItem(at: Self.queueFile)
        } else if !TestMode.enabled, let data = try? JSONSerialization.data(withJSONObject: left) {
            try? data.write(to: Self.queueFile, options: .atomic)
        }
        if failed {
            let schedule = lock.withLock { () -> Bool in defer { flushScheduled = true }; return !flushScheduled }
            if schedule {
                Task.detached { [self] in
                    try? await Task.sleep(for: .seconds(30))
                    await flush()
                }
            }
        }
    }
}
