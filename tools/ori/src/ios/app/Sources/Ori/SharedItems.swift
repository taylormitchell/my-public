import Foundation
import OriEngine

/// Applies what the share extension queued (`ShareInbox`) through the Rust engine, at launch, in front, from an `ori://share` link and in a background refresh before its sync, so a share reaches the replica and the other devices even when Ori is not opened. An entry is removed once applied, and each file as it is added, so a pass that fails part way (my-pc out of reach for a photo) leaves only the rest for the next. It also writes the folders the extension's picker offers.
@MainActor
final class SharedItems {
    static let shared = SharedItems()

    private var api: OriAPI?
    private var running: Task<[String], Never>?
    private var targetsWritten = Date.distantPast

    func start(api: OriAPI) {
        self.api = api
    }

    /// The app hands over the engine in its root's task, which can run after `OriRoot`'s first foreground pass.
    private func ready() async -> OriAPI? {
        for _ in 0..<50 where api == nil { try? await Task.sleep(for: .milliseconds(100)) }
        return api
    }

    /// Applies every queued entry, one pass at a time, and returns the folders that got something.
    @discardableResult
    func apply() async -> [String] {
        if let running { _ = await running.value }
        guard !TestMode.enabled, let api = await ready(), !ShareInbox.pending().isEmpty else { return [] }
        let work = ReadTrace.shared.began("apply shared items")
        let task = Task { await Self.applyAll(api) }
        running = task
        defer { running = nil; ReadTrace.shared.ended(work) }
        return await task.value
    }

    private static func applyAll(_ api: OriAPI) async -> [String] {
        var parents: [String] = []
        for (entry, folder) in ShareInbox.pending() {
            do {
                try await applyEntry(entry, folder: folder, api: api)
                try? FileManager.default.removeItem(at: folder)
                parents.append(entry.parent)
                Telemetry.shared.log("share applied", context: ["kind": entry.kind.rawValue, "files": entry.files.count])
            } catch {
                Telemetry.shared.log("share failed", level: "warn", context: ["kind": entry.kind.rawValue, "error": error.localizedDescription])
            }
        }
        return parents
    }

    private struct Create: Encodable {
        var parentPath: String
        var name: String?
        var body: String?
        var texts: [String]?
        var position = "top"
    }

    private static func applyEntry(_ entry: ShareInbox.Entry, folder: URL, api: OriAPI) async throws {
        let parent = entry.parent
        let title = entry.title?.trimmed
        let note = entry.note?.trimmed
        func text(_ parts: [String?]) async throws {
            let body = parts.compactMap { $0 }.joined(separator: "\n\n")
            _ = try await api.transport.call("/file/create-many", body: JSONEncoder().encode(Create(parentPath: parent, texts: [body])))
        }
        switch entry.kind {
        case .link:
            guard let url = entry.url else { return }
            // A link entry named by its title, with the page's metadata and the note as comments (LNK-12).
            let name = fileName(title ?? defaultLinkName(url)) + ".uri"
            _ = try await api.transport.call("/file/create", body: JSONEncoder().encode(Create(parentPath: parent, name: name, body: linkFile(url, entry: entry))))
        case .text:
            try await text([title.map { "# \($0)" }, entry.text?.trimmed, note])
        case .files:
            var left = entry.files
            // Added last first, so with each at the top they read in the order shared.
            for name in entry.files.reversed() {
                let file = folder.appendingPathComponent(name)
                let named = entry.files.count == 1 && title != nil ? fileName(title!) + extensionOf(name) : name
                try await add(file, name: named, parent: parent, api: api)
                try? FileManager.default.removeItem(at: file)
                left.removeAll { $0 == name }
                var rest = entry
                rest.files = left
                try ShareInbox.commit(rest, in: folder)
            }
            if let note { try await text([note]) }
        }
    }

    /// text Ori can edit becomes a file here; anything else goes through my-pc's `/fs/add`, which writes the bytes into the workspace on that host (or a database in Ori's database home), since the engine on the phone writes only text.
    private static func add(_ file: URL, name: String, parent: String, api: OriAPI) async throws {
        let size = (try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int) ?? 0
        if size < 1_000_000, let body = editableText(try Data(contentsOf: file)) {
            _ = try await api.transport.call("/file/create", body: JSONEncoder().encode(Create(parentPath: parent, name: name, body: body)))
            return
        }
        let remote = HTTPTransport()
        var components = URLComponents(string: remote.base.absoluteString + "/fs/add")!
        components.queryItems = [URLQueryItem(name: "parentPath", value: parent), URLQueryItem(name: "name", value: name)]
        var request = URLRequest(url: components.url!, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
        request.setValue(remote.clientId, forHTTPHeaderField: "x-ori-client")
        let (answer, response) = try await URLSession.shared.upload(for: request, fromFile: file)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let reason = (try? JSONDecoder().decode([String: String].self, from: answer))?["error"]
            throw OriError(message: reason ?? "Adding \(name) failed (\(status))", status: status)
        }
    }

    private static func editableText(_ data: Data) -> String? {
        guard !data.starts(with: Data("SQLite format 3".utf8)), !data.contains(0) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// The link file's text: the URL, then the page's title, description and selection, the note, the rest of what the page says, and when it was shared.
    private static func linkFile(_ url: String, entry: ShareInbox.Entry) -> String {
        let page = entry.page
        let fields: [(String, String?)] = [
            ("title", page?.title ?? entry.title?.trimmed),
            ("description", page?.description),
            ("selection", page?.selection),
            ("note", entry.note?.trimmed),
            ("author", page?.author),
            ("published", page?.published),
            ("canonical", page?.canonical.flatMap { $0 == url ? nil : $0 }),
            ("image", page?.image),
            ("shared", ISO8601DateFormatter().string(from: entry.created)),
        ]
        return linkFileText(uri: url, metadata: fields.compactMap { key, value in value.map { LinkMetadata(key: key, value: $0) } })
    }

    /// The last part of the URL's path, or its host.
    private static func defaultLinkName(_ url: String) -> String {
        guard let parsed = URL(string: url) else { return url }
        let last = parsed.lastPathComponent
        return last.isEmpty || last == "/" ? parsed.host() ?? url : last
    }

    private static func fileName(_ title: String) -> String {
        let cleaned = title.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        return String(cleaned.prefix(100))
    }

    private static func extensionOf(_ name: String) -> String {
        let ext = (name as NSString).pathExtension
        return ext.isEmpty ? "" : "." + ext
    }

    /// The folders the extension offers: the notes and default destinations, favourite folders, recent destinations and every folder in the replica. The walk takes about a second, so it runs at most every ten minutes.
    func writeTargets() async {
        guard !TestMode.enabled, ShareInbox.container != nil, Date().timeIntervalSince(targetsWritten) > 600, let api = await ready() else { return }
        let work = ReadTrace.shared.began("write share targets")
        defer { ReadTrace.shared.ended(work) }
        guard let settings = try? await api.settings(), let config = try? await api.config() else { return }
        targetsWritten = Date()
        let moveRecents = UserDefaults.standard.stringArray(forKey: "oriRecentMoveTargets") ?? []
        let root = Workspace.replicaRoot
        let folders = await Task.detached { Self.folders(root) }.value
        let known = Set(folders)
        ShareInbox.write(ShareInbox.Targets(
            notes: settings.notesParent,
            defaultParent: settings.defaultParent,
            favourites: config.favourites.filter(known.contains),
            recents: Array((ShareInbox.recents + moveRecents).filter(known.contains).uniqued().prefix(8)),
            folders: folders
        ))
    }

    nonisolated private static func folders(_ root: URL) -> [String] {
        guard let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return [] }
        var found: [String] = [""]
        let prefix = root.standardizedFileURL.path + "/"
        let work = ReadTrace.shared.began("folder walk")
        var visited = 0
        defer { ReadTrace.shared.ended(work, "\(visited) entries, \(found.count) folders") }
        for case let url as URL in walk {
            visited += 1
            if visited % 500 == 0 { ReadTrace.shared.progress(work, "\(visited) entries so far") }
            guard (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true else { continue }
            if url.lastPathComponent == "node_modules" { walk.skipDescendants(); continue }
            found.append(String(url.standardizedFileURL.path.dropFirst(prefix.count)))
        }
        return found.sorted()
    }
}

private extension Array where Element: Hashable {
    func uniqued() -> [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}
