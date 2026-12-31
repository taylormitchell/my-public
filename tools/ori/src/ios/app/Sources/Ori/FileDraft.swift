import CryptoKit
import Observation
import OriEngine
import SwiftUI

/// A text file's text as its editor has it and the stored version it was typed over. It is apart from the editor, which may be gone before a save ends. It is saved a while after the last key (the core's `saveAfterMs`), and at once by `save`; until the file holds the text it is also kept on this iPhone outside the workspace, so neither a kill nor a crash loses it.
@MainActor @Observable
final class FileDraft {
    let path: String
    var text: String { didSet { if !merging, text != oldValue { typed() } } }
    var selection: TextSelection?
    /// A version from elsewhere and the typing changed the same lines, which are now in the text twice.
    var both = false
    /// Why the last save failed; it is tried again until it succeeds.
    private(set) var failure: String?

    @ObservationIgnored private var base: Version
    /// What the saves since the last one that was confirmed tried to write; any of them may have arrived.
    @ObservationIgnored private var sent: [String]
    @ObservationIgnored private let api: OriAPI
    @ObservationIgnored private var merging = false
    @ObservationIgnored private var continues = false
    @ObservationIgnored private var editors = 0
    @ObservationIgnored private var failures = 0
    @ObservationIgnored private var told = false
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var saving: Task<Bool, Never>?

    private struct Version {
        var body: String
        var hash: String
    }

    var unsaved: Bool { text != base.body }

    private init(path: String, text: String, base: Version, sent: [String] = [], api: OriAPI) {
        self.path = path
        self.text = text
        self.base = base
        self.sent = sent
        self.api = api
    }

    // MARK: Editors

    private static var drafts: [String: FileDraft] = [:]

    /// The file's draft for an editor, which calls `close` when it goes.
    static func open(_ path: String, api: OriAPI) async throws -> FileDraft {
        if drafts[path]?.unsaved != true {
            let version = version(try await api.readSource(path))
            if let draft = drafts[path] { draft.follow(version) } else { drafts[path] = kept(path, api: api) ?? FileDraft(path: path, text: version.body, base: version, api: api) }
        }
        let draft = drafts[path]!
        draft.editors += 1
        if draft.unsaved { draft.typed() }
        return draft
    }

    /// Text typed into a file that does not hold it yet.
    static func unsavedText(_ path: String) -> String? { drafts[path].flatMap { $0.unsaved ? $0.text : nil } }

    /// Saves for an editor that goes, and answers whether the file holds the text. A save that fails goes on being tried without it.
    func close() async -> Bool {
        editors -= 1
        return await save()
    }

    /// The file may have changed elsewhere: an editor with nothing unsaved shows that, and one with typing meets it at its save (EDT-11).
    func follow() async {
        guard !unsaved, saving == nil, let read = try? await api.readSource(path) else { return }
        follow(Self.version(read))
    }

    private func follow(_ version: Version) {
        guard !unsaved, saving == nil, version.hash != base.hash else { return }
        take(version)
    }

    private static func version(_ read: OriFileSource) -> Version { Version(body: read.content ?? "", hash: read.contentHash ?? "") }

    private func typed() {
        keep()
        guard failures == 0 else { return }
        timer?.cancel()
        if unsaved { saveLater(.milliseconds(Int(fileKind(name: path).saveAfterMs))) }
    }

    private func saveLater(_ delay: Duration) {
        timer = Task {
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            timer = nil
            await save()
        }
    }

    /// Takes in a version of the file from elsewhere: its changes join the typing, and the caret stays where it was in it.
    private func take(_ theirs: Version, was: String? = nil) {
        let merge = mergeText(was: was ?? base.body, mine: text, theirs: theirs.body)
        base = theirs
        if merge.both { both = true }
        if !merge.edits.isEmpty {
            var units = Array(text.utf16)
            for edit in merge.edits.reversed() { units.replaceSubrange(Int(edit.start)..<Int(edit.end), with: edit.text.utf16) }
            let merged = String(decoding: units, as: UTF16.self)
            let moved = { (at: Int) in
                merge.edits.reduce(at) { to, edit in
                    if edit.end <= at { return to + edit.text.utf16.count - Int(edit.end - edit.start) }
                    return Int(edit.start) < at ? to + Int(edit.start) - at : to
                }
            }
            var caret: TextSelection?
            if case .selection(let range)? = selection?.indices {
                let ends = [range.lowerBound, range.upperBound].map { merged.utf16.index(merged.startIndex, offsetBy: min(moved($0.utf16Offset(in: text)), units.count)) }
                caret = TextSelection(range: ends[0]..<max(ends[0], ends[1]))
            }
            merging = true
            selection = nil
            text = merged
            selection = caret
            merging = false
        }
        keep()
    }

    // MARK: Saving

    /// Saves what is unsaved now, and answers whether the file then holds the text.
    @discardableResult func save() async -> Bool {
        timer?.cancel()
        timer = nil
        if let saving { return await saving.value }
        let task = Task {
            let saved = await write()
            saving = nil
            if saved, editors == 0 { Self.drafts[path] = nil }
            return saved
        }
        saving = task
        return await task.value
    }

    /// Saves every file when the app goes to the background, which iOS gives a little time for.
    static func saveAll(then done: @escaping () async -> Void) {
        let unsaved = drafts.values.filter(\.unsaved)
        guard !unsaved.isEmpty else { return }
        var background = UIBackgroundTaskIdentifier.invalid
        let end = {
            guard background != .invalid else { return }
            UIApplication.shared.endBackgroundTask(background)
            background = .invalid
        }
        background = UIApplication.shared.beginBackgroundTask(withName: "save files", expirationHandler: end)
        Task {
            for draft in unsaved { await draft.save() }
            end()
            await done()
        }
    }

    private func write() async -> Bool {
        while unsaved {
            let body = text
            if sent.last != body { sent = sent.suffix(4) + [body] }
            keep()
            do {
                try await api.writeFile(path, content: body, expectedHash: base.hash, continues: continues)
                continues = true
                base = Version(body: body, hash: SHA256.hash(data: Data(body.utf8)).map { String(format: "%02x", $0) }.joined())
                sent = []
                keep()
            } catch {
                let read: OriFileSource
                do { read = try await api.readSource(path) } catch let missing {
                    let gone = (missing as? OriError)?.status == 404
                    return failed(gone ? "The file was deleted or moved." : error.localizedDescription, gone: gone)
                }
                let theirs = Self.version(read)
                guard theirs.hash != base.hash else { return failed(error.localizedDescription) }
                // A save whose answer was lost comes back as a conflict with what it wrote.
                let trimmed = { (value: String) in value.trimmingCharacters(in: .newlines) }
                take(theirs, was: sent.contains { trimmed($0) == trimmed(theirs.body) } ? theirs.body : nil)
            }
        }
        failures = 0
        failure = nil
        told = false
        return true
    }

    private func failed(_ message: String, gone: Bool = false) -> Bool {
        Trace.shared.note("error", "saving \(path) failed: \(message)")
        failure = message
        if editors == 0, !told {
            told = true
            let name = (path as NSString).lastPathComponent
            // A delete from this page shows its own notice with Undo.
            if Notices.shared.current?.action == nil { Notices.shared.show(gone ? "“\(name)” was deleted or moved, so what you typed was not saved to it" : "\(name) is not saved yet: \(message)") }
        }
        // The text of a file that is gone waits on this iPhone, in case the delete is undone.
        if gone, editors == 0 {
            Self.drafts[path] = nil
        } else {
            saveLater(.seconds([3, 10, 30, 60][min(failures, 3)]))
        }
        failures += 1
        return false
    }

    // MARK: Kept on this iPhone

    private struct Kept: Codable {
        let path: String
        let text: String
        /// Of the version the text was typed over. Builds before autosave kept no `base`; without it a file changed since keeps both texts.
        let hash: String?
        var base: String?
        var sent: [String]?
    }

    private static var folder: URL { Workspace.replicaRoot.deletingLastPathComponent().appendingPathComponent("quick-note-drafts", isDirectory: true) }
    private static func file(_ path: String) -> URL { folder.appendingPathComponent(SHA256.hash(data: Data(path.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined() + ".json") }

    private static func kept(_ path: String, api: OriAPI) -> FileDraft? { kept(at: file(path), api: api) }
    private static func kept(at file: URL, api: OriAPI) -> FileDraft? {
        guard let data = try? Data(contentsOf: file), let kept = try? JSONDecoder().decode(Kept.self, from: data) else { return nil }
        return FileDraft(path: kept.path, text: kept.text, base: Version(body: kept.base ?? "", hash: kept.hash ?? ""), sent: kept.sent ?? [], api: api)
    }

    private func keep() {
        let file = Self.file(path)
        guard unsaved else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        do {
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            try JSONEncoder().encode(Kept(path: path, text: text, hash: base.hash, base: base.body, sent: sent)).write(to: file, options: .atomic)
        } catch {
            Trace.shared.note("error", "keeping a draft of \(path) failed: \(error.localizedDescription)")
        }
    }

    private static var restored = false

    /// Once per launch, saves what the last one could not.
    static func saveLeftovers(api: OriAPI) async {
        guard !restored else { return }
        restored = true
        for file in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] {
            guard let draft = kept(at: file, api: api) else { continue }
            if drafts[draft.path] == nil {
                drafts[draft.path] = draft
                draft.told = true
                draft.keep()
                await draft.save()
            }
            if file.lastPathComponent != Self.file(draft.path).lastPathComponent { try? FileManager.default.removeItem(at: file) }
        }
    }
}
