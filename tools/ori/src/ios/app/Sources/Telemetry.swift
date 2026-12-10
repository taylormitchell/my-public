import Foundation
import UIKit

/// Sends the chain from a Tide sync to fresh rows (syncs, index catch-ups, page reloads) to the shared telemetry database on my-server (app `ori`, runtime `ios`), so agents can tell why the phone showed something stale without Taylor copying logs. It posts over the tailnet through app-server's path routing, which needs no token. Events are batched and sent every few seconds and when the app leaves the front; a failed batch is retried with the next one.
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

    func log(_ message: String, level: String = "info", context: [String: Any] = [:]) {
        guard !TestMode.enabled else { return }
        let event: [String: Any] = [
            "id": UUID().uuidString,
            "occurredAt": ISO8601DateFormatter.string(from: Date(), timeZone: .gmt, formatOptions: [.withInternetDateTime, .withFractionalSeconds]),
            "level": level,
            "kind": "log",
            "message": String(message.prefix(4000)),
            "logger": "fresh",
            "context": context.merging(["deviceId": deviceId]) { mine, _ in mine },
            "device": ["machine": machine],
        ]
        let schedule = lock.withLock {
            pending.append(event)
            if pending.count > 500 { pending.removeFirst(pending.count - 500) }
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
        let body: [String: Any] = ["source": ["app": "ori", "env": "production", "runtime": "ios", "release": release], "events": batch]
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let status = ((try? await URLSession.shared.data(for: request))?.1 as? HTTPURLResponse)?.statusCode ?? 0
        // Network failures (Tailscale off) and server errors are retried with the next batch; a rejected batch is dropped.
        if status == 0 || status >= 500 { lock.withLock { pending = Array((batch + pending).suffix(500)) } }
    }
}
