import Foundation

enum Log {
    static let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Panes/panes.log")
    private static let maxBytes = 5_000_000
    private static let queue = DispatchQueue(label: "panes.log")
    private static var lastThrottled: [String: Date] = [:]
    private static let stamp: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        formatter.timeZone = .current
        return formatter
    }()

    static func write(_ event: String, _ fields: [String: Any] = [:], throttle key: String? = nil) {
        let now = Date()
        let time = stamp.string(from: now)
        queue.async {
            if let key {
                if let last = lastThrottled[key], now.timeIntervalSince(last) < 60 { return }
                lastThrottled[key] = now
            }
            let body = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            let tail = body == "{}" ? "}" : "," + body.dropFirst()
            append("{\"ts\":\"\(time)\",\"event\":\"\(event)\"\(tail)\n")
        }
    }

    static func flush() {
        queue.sync {}
    }

    private static func append(_ line: String) {
        let manager = FileManager.default
        try? manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let size = (try? manager.attributesOfItem(atPath: url.path))?[.size] as? Int ?? 0
        if size > maxBytes {
            let old = url.appendingPathExtension("1")
            try? manager.removeItem(at: old)
            try? manager.moveItem(at: url, to: old)
        }
        if !manager.fileExists(atPath: url.path) { manager.createFile(atPath: url.path, contents: nil) }
        guard let handle = try? FileHandle(forWritingTo: url) else { return }
        defer { try? handle.close() }
        _ = try? handle.seekToEnd()
        try? handle.write(contentsOf: Data(line.utf8))
    }
}
