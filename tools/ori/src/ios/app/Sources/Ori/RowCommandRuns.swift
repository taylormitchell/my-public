import SwiftUI

/// Ori's clipboard on this phone (ST-12 keeps it per device): what Copy, Copy link and Cut stored, as `ori-view`'s clipboard entries, which its Paste rules read.
@MainActor
final class OriClipboard {
    static let shared = OriClipboard()
    var entries: [[String: Any]] = []

    /// The plain-text form (CLP-05), as web's `clipboardPlainText`: text as it is, a heading as its `ori:` link, an entry as its repo-relative path, `.` for the workspace root.
    static func plainText(_ entries: [[String: Any]]) -> String {
        let unreserved = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.!~*'()")
        func encoded(_ text: String) -> String { text.addingPercentEncoding(withAllowedCharacters: unreserved) ?? text }
        return entries.map { entry in
            switch entry["kind"] as? String {
            case "text": return entry["text"] as? String ?? ""
            case "heading-link":
                let directory = (entry["directoryPath"] as? String ?? "").split(separator: "/", omittingEmptySubsequences: false).map { encoded(String($0)) }.joined(separator: "/")
                return "ori:/\(directory)#\(encoded(entry["entryPath"] as? String ?? ""))"
            default:
                let path = (entry["paste"] as? String == "link" ? entry["targetPath"] as? String : nil) ?? entry["path"] as? String ?? ""
                return path.isEmpty ? "." : path
            }
        }.joined(separator: "\n")
    }
}

/// The work behind the row commands that take more than one call; `CommandRunner.handlers` names them by id.
extension CommandRunner {
    /// What `ori-view` answers to a creation request (`insertion`, `paste`, `clipboard`) for `targets`.
    func creation(_ request: [String: Any], _ targets: [CommandTarget]) -> Any? {
        var request = request
        request["keys"] = targets.map(\.id)
        let page = targets.first?.page ?? RowPage(path: "", zoom: nil)
        return store.source.creation(page, data: store.rowData(), request).flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) }
    }

    /// Copy and Copy link keep `ori-view`'s clipboard entries for Paste, and put their plain-text form on the system pasteboard.
    func keep(_ command: String, _ targets: [CommandTarget], _ status: String) {
        guard let entries = creation(["kind": "clipboard", "command": command], targets) as? [[String: Any]], !entries.isEmpty else { return }
        OriClipboard.shared.entries = entries
        copy(OriClipboard.plainText(entries), status, {})
    }

    /// Insert above and Insert below: the draft starts where `ori-view`'s insertion puts it (PLC-02).
    func insert(_ command: String, _ targets: [CommandTarget], _ finish: () -> Void) {
        defer { finish() }
        guard let insertion = creation(["kind": "insertion", "command": command], targets) as? [String: Any], let page = insertion["directoryPath"] as? String else { return }
        let relativeTo = insertion["relativeTo"] as? String
        let kind = DraftKind(draftType: insertion["type"] as? String ?? "text", text: "")
        OriComposer.shared.start(kind, in: DraftPlacement(page: page, relativeTo: relativeTo, above: insertion["position"] as? String == "above"), store: store)
    }

    func cut(_ targets: [CommandTarget], _ finish: @escaping () -> Void) {
        guard let plan = commands(targets)?.delete else { return finish() }
        Task {
            let paths = plan.rows.compactMap { $0.delete ?? $0.unmatch?.path }
            _ = await store.predicting(["kind": "remove", "paths": paths], failure: "Could not cut") {
                let (entries, message) = try await store.api.cut(plan.rows)
                OriClipboard.shared.entries = entries
                Notices.shared.show(plan.rows.contains { $0.unmatch != nil } ? "\(message); Paste places a link" : paths.count == 1 ? "Cut “\(targets[0].label)”" : "Cut \(paths.count) items")
            }
            finish()
        }
    }

    /// Paste below, above or inside, as copies or with `asLink` as links (CLP-05, CLP-06, LNK-04).
    func paste(_ command: String, _ targets: [CommandTarget], asLink: Bool, _ finish: @escaping () -> Void) {
        let entries = OriClipboard.shared.entries
        guard let spot = creation(["kind": "paste", "command": command], targets) as? [String: Any], !entries.isEmpty else {
            store.banner = "Clipboard is empty"
            return finish()
        }
        Task {
            _ = await store.predicting(nil, failure: "Could not paste") {
                try await store.api.paste(entries, at: spot, asLink: asLink)
                if entries.allSatisfy({ $0["kind"] as? String == "cut-entry" }) { OriClipboard.shared.entries = [] }
                await store.refresh()
            }
            finish()
        }
    }

    /// Turn into heading, or back into text, with `ori-view`'s rule for the new source (NEW-06).
    func turnIntoHeading(_ target: CommandTarget, _ finish: @escaping () -> Void) {
        let raw = target.item.rawText ?? ""
        guard let turned = RowSource.draft(["event": "turn-into", "text": raw, "heading": target.kind != .heading]) as? String else { return finish() }
        Task {
            await OriTextEditing.write(.init(path: target.item.path, original: raw), turned, store: store)
            finish()
        }
    }

    /// Expand subtree: the row and every container under it, layer by layer, loading each as it opens.
    func expandSubtree(_ target: CommandTarget, _ finish: @escaping () -> Void) {
        Task {
            if let key = target.key { await store.expand(key) }
            for _ in 0..<8 {
                await store.loadShown()
                let below = store.rows(target.page.path).drop { $0.id != target.id }
                guard let depth = below.first?.depth else { break }
                var closed: [DisclosureKey] = []
                for row in below.dropFirst().prefix(while: { $0.depth > depth }) {
                    if case .item(let item) = row.kind, item.expandable, !item.expanded { closed.append(item.key) }
                    if case .loading(let path) = row.kind { await store.loadExpansion(path, page: target.page.path) }
                }
                if closed.isEmpty { break }
                for key in closed { await store.expand(key) }
            }
            finish()
        }
    }

    /// Collapse subtree: the row and every expanded container under it.
    func collapseSubtree(_ target: CommandTarget) {
        let below = store.rows(target.page.path).drop { $0.id != target.id }
        guard let depth = below.first?.depth else { return }
        for row in below.dropFirst().prefix(while: { $0.depth > depth }) {
            if case .item(let item) = row.kind, item.expanded { store.collapse(item.key) }
        }
        if let key = target.key { store.collapse(key) }
    }

    /// The rows of a heading's section: the heading and what follows it until a heading of its level or higher, less the blank texts just before that (MOD-09).
    func section(_ target: CommandTarget) -> [String] {
        let rows = store.rows(target.page.path, zoom: target.page.zoom).drop { $0.id != target.id }
        guard let first = rows.first else { return [] }
        var run = Array(rows.dropFirst().prefix { row in
            if case .heading(_, let level, _, _) = row.kind, row.depth <= first.depth { return level > target.item.headingLevel }
            return row.depth >= first.depth
        })
        while let last = run.last, case .text(let item, _) = last.kind, last.depth == first.depth, (item.rawText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            run.removeLast()
        }
        return [first.id] + run.filter { $0.target != nil }.map(\.id)
    }

    func setTodo(_ targets: [CommandTarget], _ patch: TodoPatch, failure: String, _ finish: @escaping () -> Void) {
        Task {
            _ = await store.predicting(nil, failure: failure) { try await store.api.updateTodos(targets.map(\.item.path), patch) }
            finish()
        }
    }

    func call(_ failure: String, _ finish: @escaping () -> Void, _ run: @escaping () async throws -> Void) {
        Task {
            _ = await store.predicting(nil, failure: failure, run)
            finish()
        }
    }

    func copy(_ text: String?, _ what: String, _ finish: () -> Void) {
        if let text {
            UIPasteboard.general.string = text
            Notices.shared.show("Copied \(what)")
        }
        finish()
    }

    func open(_ address: String?, _ finish: () -> Void) {
        if let address, let url = URL(string: address) { UIApplication.shared.open(url) }
        finish()
    }
}

extension OriItem {
    /// The todo's URL field (TDO-08), as Open URL and Copy URL read it.
    var url: String? { frontmatter["url"]?.string }
    /// The session the item's agent works in, or that a session link names (AGT-13).
    var sessionURI: String? { assignee?.uri ?? link?["uri"]?.string }
    /// A link to an agent session, which opens the session rather than a page.
    var opensSession: Bool { link?["session"] != nil }
}

extension OriStore {
    func collapse(_ key: DisclosureKey) {
        if disclosure[key] == .expanded { toggleExpanded(key) }
    }
}

/// Query… for a folder or query: its saved expression in an alert (QRY-05), as Rename edits a name.
@MainActor
final class QueryEditing: ObservableObject {
    static let shared = QueryEditing()

    @Published var path: String?
    @Published var text = ""

    func begin(_ path: String, current: String?) {
        text = current ?? ""
        self.path = path
    }

    func save(_ path: String?, store: OriStore) async {
        guard let path else { return }
        let expression = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await store.api.updateListing(path, field: "query", value: expression.isEmpty ? nil : expression)
            await store.load(path)
            await store.refresh()
        } catch where !error.isCancellation {
            store.banner = "Could not save the query: \(error.localizedDescription)"
        } catch {}
    }
}
