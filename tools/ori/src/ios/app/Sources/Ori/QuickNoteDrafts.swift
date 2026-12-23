import Foundation
import Observation

/// A text file as its editor last read or wrote it. It is apart from the view, which may be gone before a write ends.
@MainActor @Observable
final class WrittenFile {
    var text = ""
    var hash: String?
    private var writing: Task<Void, Error>?

    /// One write at a time: a second would send the hash the first is replacing, and be refused.
    func write(_ content: String, to path: String, overwrite: Bool, quickNote: Bool, api: OriAPI) async throws {
        let previous = writing
        let next = Task {
            _ = await previous?.result
            guard overwrite || content != text else { return }
            do {
                try await api.writeFile(path, content: content, expectedHash: overwrite ? nil : hash)
            } catch {
                // A write to a missing file is answered as an operation this iPhone does not serve.
                do { _ = try await api.readSource(path) } catch let gone as OriError where gone.status == 404 { throw OriError(message: "The file was deleted or moved.", status: 404) }
                throw error
            }
            hash = (try? await api.readSource(path))?.contentHash ?? hash
            text = content
            if quickNote, let draft = QuickNoteDraft.read(path) {
                if draft.text == content { QuickNoteDraft.drop(path) } else { QuickNoteDraft(path: path, text: draft.text, hash: hash).keep() }
            }
        }
        writing = next
        try await next.value
    }

    func settle() async { _ = await writing?.result }
}

/// A quick note's unsaved text, kept on this iPhone outside the workspace until the note holds it, so neither a kill nor a crash loses it. Keeping it syncs nothing and adds nothing to undo.
struct QuickNoteDraft: Codable {
    let path: String
    let text: String
    /// Of the note as it was when the text was typed over it.
    let hash: String?

    private static var folder: URL { Workspace.replicaRoot.deletingLastPathComponent().appendingPathComponent("quick-note-drafts", isDirectory: true) }
    private static func file(_ path: String) -> URL { folder.appendingPathComponent((path as NSString).lastPathComponent + ".json") }
    private static func decode(_ file: URL) -> QuickNoteDraft? { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(QuickNoteDraft.self, from: $0) } }

    static func read(_ path: String) -> QuickNoteDraft? { decode(file(path)).flatMap { $0.path == path ? $0 : nil } }
    static func drop(_ path: String) { try? FileManager.default.removeItem(at: file(path)) }

    func keep() {
        do {
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            try JSONEncoder().encode(self).write(to: Self.file(path), options: .atomic)
        } catch {
            Trace.shared.note("error", "keeping a draft of \(path) failed: \(error.localizedDescription)")
        }
    }

    /// Puts the text into its note. A note changed since keeps its change, and the text goes into a new note beside it. A note that is gone stays gone: this throws and the draft waits, in case the delete is undone.
    @MainActor func restore(api: OriAPI) async throws {
        let note = try await api.readSource(path)
        let trimmed = { (value: String) in value.trimmingCharacters(in: .whitespacesAndNewlines) }
        if note.contentHash == hash {
            try await api.writeFile(path, content: text, expectedHash: hash)
        } else if trimmed(note.content ?? "") != trimmed(text) {
            let name = (path as NSString).lastPathComponent
            let copy = "\((name as NSString).deletingPathExtension) (recovered).md"
            _ = try await api.createQuickNote(parent: (path as NSString).deletingLastPathComponent, name: copy, body: text)
            Notices.shared.show("“\(name)” changed elsewhere; what you typed is in “\(copy)”")
        }
        Self.drop(path)
    }

    /// Once per launch: a draft found later belongs to an editor that is still open.
    @MainActor private static var restored = false

    @MainActor static func restoreLeftovers(api: OriAPI) async {
        guard !restored else { return }
        restored = true
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for draft in files.compactMap(decode) {
            do {
                try await draft.restore(api: api)
            } catch {
                Trace.shared.note("error", "restoring the draft of \(draft.path) failed: \(error.localizedDescription)")
                if (error as? OriError)?.status != 404 { Notices.shared.show("Could not save \((draft.path as NSString).lastPathComponent): \(error.localizedDescription)") }
            }
        }
    }
}
