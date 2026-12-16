import Foundation

/// The hand-off between the app and the Today widget, in their App Group container. The widget cannot afford the Rust engine and cannot reach the replica, so the app writes Today's open todos to `widget/today.json` after each sync, each write and each pass in front, and the widget draws that. The widget's Complete button queues the todo under `widget/complete/`, which the app completes through the engine.
struct TodaySnapshot: Codable {
    struct Row: Codable, Hashable, Identifiable {
        var path: String
        var title: String
        var state: TodoState
        var agent: AgentState?
        /// The overdue chip's text ("Dec 3"), when the todo is overdue.
        var overdue: String?
        /// The link provider's mark the glyph draws in the agent's place, when the todo has one; absent in snapshots written before it existed.
        var mark: LinkMark?

        var id: String { path }
    }

    static let page = "views/today"

    var written: Date
    /// The date Today was evaluated for (yyyy-MM-dd).
    var day: String
    var rows: [Row]

    private static var folder: URL? { ShareInbox.container?.appendingPathComponent("widget", isDirectory: true) }
    private static var file: URL? { folder?.appendingPathComponent("today.json") }
    private static var completions: URL? { folder?.appendingPathComponent("complete", isDirectory: true) }

    static func read() -> TodaySnapshot? {
        guard let file, let data = try? Data(contentsOf: file), var snapshot = try? decoder.decode(TodaySnapshot.self, from: data) else { return nil }
        let queued = Set(queuedCompletions().map(\.path))
        snapshot.rows.removeAll { queued.contains($0.path) }
        return snapshot
    }

    func write() {
        guard let folder = Self.folder, let file = Self.file, let data = try? Self.encoder.encode(self) else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
    }

    /// Queues a todo for the app to complete; the widget leaves it out from now on.
    static func queueCompletion(_ path: String) {
        guard let completions else { return }
        try? FileManager.default.createDirectory(at: completions, withIntermediateDirectories: true)
        let id = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString)"
        try? encoder.encode(["path": path]).write(to: completions.appendingPathComponent("\(id).json"), options: .atomic)
    }

    /// Queued completions, oldest first, each with its file.
    static func queuedCompletions() -> [(path: String, file: URL)] {
        guard let completions, let files = try? FileManager.default.contentsOfDirectory(at: completions, includingPropertiesForKeys: nil) else { return [] }
        return files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }.compactMap { file in
            guard let data = try? Data(contentsOf: file), let path = (try? decoder.decode([String: String].self, from: data))?["path"] else { return nil }
            return (path, file)
        }
    }

    /// Links the widget opens: `ori://show/<path>` shows an item, with Today under it so Back returns there, and `ori://new/<page>` opens the page with a new draft.
    static func link(show path: String) -> URL { URL(string: "ori://show/" + encoded(path))! }
    static func link(new page: String) -> URL { URL(string: "ori://new/" + encoded(page))! }

    private static func encoded(_ path: String) -> String {
        path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? path
    }

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }()
    private static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }()
}
