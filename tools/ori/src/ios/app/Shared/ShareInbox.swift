import Foundation

/// The hand-off between the share extension and the app, in their App Group container. The extension cannot open the Rust engine or reach the replica, which is in the app's own container, so it queues what was shared under `inbox/<id>/` (`item.json` plus any files) and the app applies each through the engine, then removes it. The app writes `targets.json`, the folders the extension's picker offers.
enum ShareInbox {
    static let group = "group.org.taylormitchell.ori"

    static var container: URL? { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) }
    static var inbox: URL? { container?.appendingPathComponent("inbox", isDirectory: true) }
    static var targetsFile: URL? { container?.appendingPathComponent("targets.json") }
    static var defaults: UserDefaults? { UserDefaults(suiteName: group) }

    /// What one share became. `files` are names inside the entry's folder.
    struct Entry: Codable {
        enum Kind: String, Codable { case link, text, files }
        var id: String
        var created: Date
        var parent: String
        var kind: Kind
        var url: String?
        var title: String?
        var text: String?
        var note: String?
        var files: [String] = []
        /// What the shared page says of itself, for a link's metadata (LNK-12).
        var page: Page?
    }

    /// A shared page's metadata: from Safari, what `GetPage.js` read in the page; from other apps, the title they or the page give.
    struct Page: Codable {
        var title: String?
        var description: String?
        var selection: String?
        var canonical: String?
        var author: String?
        var published: String?
        var image: String?
    }

    struct Targets: Codable {
        var notes: String
        var defaultParent: String
        var favourites: [String]
        var recents: [String]
        var folders: [String]
    }

    static func targets() -> Targets? {
        guard let file = targetsFile, let data = try? Data(contentsOf: file) else { return nil }
        return try? decoder.decode(Targets.self, from: data)
    }

    static func write(_ targets: Targets) {
        guard let file = targetsFile, let data = try? encoder.encode(targets) else { return }
        try? data.write(to: file, options: .atomic)
    }

    /// Folders shares went to, newest first; the extension adds to it and the app reads it for `targets.json`.
    static var recents: [String] { defaults?.stringArray(forKey: "shareRecents") ?? [] }

    static func used(_ parent: String) {
        defaults?.set(Array(([parent] + recents.filter { $0 != parent }).prefix(6)), forKey: "shareRecents")
    }

    /// A new entry's folder; the caller copies files into it, then `commit`s.
    static func begin(_ id: String) throws -> URL {
        guard let inbox else { throw CocoaError(.fileNoSuchFile) }
        let folder = inbox.appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// `item.json` is written last, so the app never sees an entry whose files are still being copied.
    static func commit(_ entry: Entry, in folder: URL) throws {
        try encoder.encode(entry).write(to: folder.appendingPathComponent("item.json"), options: .atomic)
    }

    /// Queued entries, oldest first, each with its folder.
    static func pending() -> [(entry: Entry, folder: URL)] {
        guard let inbox, let folders = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) else { return [] }
        return folders.compactMap { folder in
            guard let data = try? Data(contentsOf: folder.appendingPathComponent("item.json")), let entry = try? decoder.decode(Entry.self, from: data) else { return nil }
            return (entry, folder)
        }.sorted { $0.entry.created < $1.entry.created }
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
