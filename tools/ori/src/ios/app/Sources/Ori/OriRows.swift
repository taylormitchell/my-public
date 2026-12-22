import Foundation
import OriEngine

enum ItemKind {
    case todo, folder, markdown, link, database, file
}

extension OriItem {
    var kind: ItemKind {
        if type == "todo" { return .todo }
        if entryKind == "directory" { return .folder }
        if type == "md" { return .markdown }
        if let uri = link?["uri"]?.string { return uri.hasPrefix("sqlite") ? .database : .link }
        return type == "link" ? .link : .file
    }

    var isContainer: Bool { entryKind == "directory" && type != "error" }
    var hasQuery: Bool { frontmatter["query"]?.string != nil }

    /// The emoji an item's metadata `icon` sets in place of its type icon; a todo keeps its state shape.
    var emoji: String? { isTodo ? nil : frontmatter["icon"]?.string?.trimmed }

    /// What a row shows: a symlink is its target, which keeps the link's own name unless it is a todo.
    var resolved: OriItem {
        guard entryKind == "symlink", let target else { return self }
        return OriItem(
            path: target.path, name: target.type == "todo" ? target.name : name, type: target.type, entryKind: target.entryKind,
            targetPath: nil, title: target.type == "todo" ? target.title : nil, frontmatter: target.frontmatter, assignee: assignee,
            hasChildren: hasChildren, editableSource: editableSource, activityAt: activityAt, link: link, isResult: isResult,
            presentationKind: presentationKind, renderedText: renderedText, rawText: rawText, target: nil, blocker: target.blocker
        )
    }

    /// a todo or folder shows its title, falling back to its name.
    var label: String {
        if isTodo || entryKind == "directory" || type == "decision", let title = title?.trimmed { return title }
        return kind == .link || kind == .database ? name.replacingOccurrences(of: ".uri", with: "", options: [.anchored, .backwards]) : name
    }

    /// A symlink shown under its own name, with no title.
    func renamed(_ name: String) -> OriItem {
        OriItem(path: path, name: name, type: type, entryKind: entryKind, targetPath: targetPath, title: nil, frontmatter: frontmatter, assignee: assignee, hasChildren: hasChildren, editableSource: editableSource, activityAt: activityAt, link: link, isResult: isResult, presentationKind: presentationKind, renderedText: renderedText, rawText: rawText, target: target, blocker: blocker)
    }

    /// A heading's text without its `#` marker, which only the type scale shows.
    var headingText: String { (renderedText ?? rawText ?? "").drop { $0 == "#" }.trimmingCharacters(in: .whitespaces) }

    var headingLevel: Int { (rawText ?? "").prefix { $0 == "#" }.count }
}

extension String {
    var trimmed: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}

/// One line of a page, as `ori-view` built it.
struct OriRow: Identifiable {
    enum Kind {
        case heading(OriItem, level: Int, folded: Bool, key: DisclosureKey)
        case text(OriItem, key: DisclosureKey)
        case item(ItemRow)
        case filtered
        case group
        case loading(path: String)
        case failure(path: String, message: String)
        case note(String)
        case preview
        case decisionPreview(path: String)
        case showMore(count: Int)
        case commentsHeading
        case commentAdd(path: String)
        case comment(OriComment)
        case commentsOlder(path: String, count: Int)
        /// A creation draft of `type`, open or submitted, where compose places it (ORI-217).
        case draft(type: String)
    }

    let id: String
    let depth: Int
    let kind: Kind
    /// The page the row was built for, which placement answers over.
    var page = RowPage(path: "", zoom: nil)
    /// The row's part of the page's screen tree: which parts it has and what a press on each runs; nil for rows the tree does not describe.
    var node: ScreenNode?

    var todo: TodoRowState? {
        if case .item(let row) = kind { return row.todo }
        return nil
    }

    var isItem: Bool {
        if case .item = kind { return true }
        return false
    }

    /// What the row is drawn as: a row a draft became keeps the draft's id, so it stays the same row on screen (ORI-217).
    var drawn: String { node?.id ?? id }

    var draftType: String {
        if case .draft(let type) = kind { return type }
        return "text"
    }
}

/// A page of rows: its path, and the section under a heading it is zoomed into.
struct RowPage {
    let path: String
    let zoom: (heading: String, level: Int)?

    var id: String { "\(path)#\(zoom?.heading ?? "")" }
}

/// What `ori-view` answers to Move up, Move down, Indent, Outdent, or a drop: the request to make, or why not. The same answer the web and the TUI act on.
struct RowPlacement: Decodable {
    struct Expand: Decodable { let key: String; let directoryPath: String; let entryPath: String; let path: String; let expanded: Bool; let title: String }
    struct Group: Decodable { let field: String; let key: String }
    struct GroupDrop: Decodable { let paths: [String]; let group: Group; let hostKind: String; let hostPath: String; let relativeTo: String?; let position: String }
    let kind: String
    let hostKind: String?
    let hostPath: String?
    let paths: [String]?
    let parentPath: String?
    let relativeTo: String?
    let position: String?
    let reason: String?
    let expand: Expand?
    let drop: GroupDrop?
}

/// A row a drop may land beside, as `drag-candidates` answers and `resolveDrop` takes back.
struct DropRowInfo: Decodable {
    let key: String
    let depth: Int
    let directoryPath: String
    let entryPath: String
    let container: Bool
    let expanded: Bool
    let path: String
}

/// Where a drop lands: the container and anchor it makes its request with, the depth the indicator shows at, and the container row it goes into.
struct DropTargetInfo: Decodable {
    struct Into: Decodable { let key: String; let path: String; let expanded: Bool }
    let parentPath: String
    let relativeTo: String?
    let position: String
    let depth: Int
    let into: Into?
}

/// The row keys a drag of a query's list or a grouped page's row moves among, and whether it stays in its group.
struct FlatOrder: Decodable {
    let keys: [String]
    let confined: Bool
}

struct ItemRow {
    /// The entry as listed, with a symlink as its target.
    let item: OriItem
    /// The entry's own path in its listing, which a symlink's differs from `item.path`.
    let entryPath: String
    let symlink: Bool
    let key: DisclosureKey
    let expandable: Bool
    let expanded: Bool
    let todo: TodoRowState?
    /// What Remove does to the row, as its swipe names it (ORG-04); nil where it is a plain deletion.
    var remove: RowRemove? = nil
}

/// What Remove does to one row: the swipe's text ("Later", "Delete link"), whether it deletes, and whether Delete does something else.
struct RowRemove {
    let short: String
    let deletes: Bool
    let differs: Bool

    init?(_ raw: Any?) {
        guard let raw = raw as? [String: Any], let short = raw["short"] as? String else { return nil }
        self.short = short
        deletes = raw["deletes"] as? Bool ?? true
        differs = raw["differs"] as? Bool ?? false
    }
}

struct OriFailure {
    let message: String
    /// The service answered and refused, as it does a query it cannot run; false when it could not be reached.
    let refused: Bool
}

/// The Swift objects a row's item references name (`ItemRef`), which the client resolves as the web's `view.ts` does, and the device's display choices.
struct RowData {
    var listings: [String: OriListing] = [:]
    var queries: [String: OriQuery] = [:]
    var comments: [String: OriCommentPage] = [:]
    var disclosure: [DisclosureKey: DisclosureState] = [:]
    var revealed: Set<String> = []
    var revealedFileRows: Set<String> = []
    var collapsedGroups: [String: Set<String>] = [:]
    var groupings: [String: PageGrouping] = [:]
    var showHidden = false
    var layout = "document"
    /// Rows a removal in flight hides (ASY-01).
    var removals: [String] = []
    /// Rows a page shows the contents of without being expanded, by page.
    var contents: [String: Set<String>] = [:]
    var allComments: Set<String> = []
    /// The item `ori-store` holds for a path, which a `store` ref names: any item a read brought, a file's too.
    var heldItem: (String) -> OriItem? = { _ in nil }
}

/// A page's rows from `ori-store` (`PageStore`), which reads what the page needs, holds it in its `ori-view` and builds every layout's rows, folds, filtered rows, groups, comments section and todo state. One build per page draw.
final class RowSource {
    let core = PageStore()
    /// Why the last build of a page gave no rows, by page.
    private(set) var problems: [String: String] = [:]
    private var answers: [String: Data] = [:]
    private var items: [String: (stamp: UInt64, item: OriItem?)] = [:]

    /// The item the store holds for `path`, decoded again only when its answer changed.
    func item(_ path: String) -> OriItem? {
        guard let stamp = (try? core.stamp(kind: "item", path: path)) ?? nil else { return nil }
        if let cached = items[path], cached.stamp == stamp { return cached.item }
        let item = ((try? core.heldJson(kind: "item", path: path)) ?? nil).flatMap { try? JSONDecoder().decode(OriItem.self, from: Data($0.utf8)) }
        items[path] = (stamp, item)
        return item
    }

    /// Forgets the placement, command and creation answers, after what the store holds changed.
    func invalidate() { answers = [:] }

    /// What `path`'s page loads (`ori-store`'s `Page`): each expanded row, nested ones too, with the path whose contents it shows, the file rows shown as their content, and its comments.
    func storePage(_ path: String, data: RowData) -> String {
        var expanded = data.expandedPaths(path)
        for shown in data.contents[path] ?? [] { expanded["content:\(shown)"] = shown }
        let page: [String: Any] = ["path": path, "expanded": expanded, "comments": data.allComments.contains(path) ? 100_000 : 3]
        return (try? JSONSerialization.data(withJSONObject: page)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    /// The rows of `path`'s page, with the drafts compose places among them; `zoom` cuts them to the section under a heading.
    func page(_ path: String, data: RowData, zoom: (heading: String, level: Int)? = nil) -> [OriRow] {
        let (raw, tree) = built(path, data: data, zoom: zoom)
        let page = RowPage(path: path, zoom: zoom)
        return raw.compactMap { raw in
            guard var row = OriRow(raw: raw, data: data) else { return nil }
            row.page = page
            row.node = tree.rows[row.id]
            return row
        }
    }

    /// The rows of `path`'s page as `ori-view` builds them, before they are resolved to the Swift items, and the page's screen tree, which a touch client's build answers beside them.
    func built(_ path: String, data: RowData, zoom: (heading: String, level: Int)? = nil) -> (rows: [[String: Any]], tree: ScreenTree) {
        var options = pageOptions(RowPage(path: path, zoom: zoom), data: data)
        options["mode"] = "page"
        options["screen"] = ["client": ["platform": "ios", "input": "touch"], "ui": ["metadataFlipped": false]] as [String: Any]
        do {
            let body = try JSONSerialization.data(withJSONObject: options)
            let text = try core.rows(page: storePage(path, data: data), options: String(decoding: body, as: UTF8.self))
            let tree = try JSONDecoder().decode(Built.self, from: Data(text.utf8))
            let json = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
            problems[path] = nil
            return (json?["rows"] as? [[String: Any]] ?? [], ScreenTree(tree.screen))
        } catch {
            let message = "Couldn't draw \(path): \(error)"
            if problems[path] != message {
                problems[path] = message
                Telemetry.shared.log("page not loaded", level: "warn", context: ["path": path, "reason": message])
            }
            return ([], ScreenTree())
        }
    }

    private struct Built: Decodable { let screen: ScreenNode }

    /// What `ori-view` answers to a placement request for the rows of `page`; the requests are `ori-view`'s `placement` calls (`structure`, `hosts`, `carried`, `drag-candidates`, `drop`, `flat-drag`, `flat-drop`).
    func placement(_ page: RowPage, data: RowData, selected: [String] = [], _ request: [String: Any]) -> Data? {
        answer(page, data: data, selected: selected, request) { try self.core.placement(options: $0, request: $1) }
    }

    /// What `ori-view` offers for the rows with `keys` on `page` (the page's selection, when `selection`): every command's availability, label and hint, and the phone sheet they get. `client` is the record of what this client can show and run.
    func commands(_ page: RowPage, data: RowData, keys: [String], selection: Bool, client: [String: Any]) -> RowCommands? {
        var request: [String: Any] = ["keys": keys, "client": client]
        if selection { request["selection"] = true }
        let answer = answer(page, data: data, selected: selection ? keys : [], request) { try self.core.commands(options: $0, request: $1) }
        return answer.flatMap { try? JSONDecoder().decode(RowCommands.self, from: $0) }
    }

    private func answer(_ page: RowPage, data: RowData, selected: [String], _ request: [String: Any], _ ask: (String, String) throws -> String) -> Data? {
        var options = pageOptions(page, data: data)
        options["scoped"] = true
        if !selected.isEmpty {
            options["selectionActive"] = true
            options["selectionRowKeys"] = selected
        }
        guard let body = try? JSONSerialization.data(withJSONObject: options, options: [.sortedKeys]), let call = try? JSONSerialization.data(withJSONObject: request, options: [.sortedKeys]) else { return nil }
        let (optionsText, requestText) = (String(decoding: body, as: UTF8.self), String(decoding: call, as: UTF8.self))
        let key = "\(optionsText)\n\(requestText)"
        if let known = answers[key] { return known }
        guard let text = try? ask(optionsText, requestText) else { return nil }
        let answer = Data(text.utf8)
        answers[key] = answer
        return answer
    }

    /// What `ori-view` answers to a creation request on `page` (`insertion`, `default-type`, `view`), as JSON.
    func creation(_ page: RowPage, data: RowData, _ request: [String: Any]) -> Data? {
        answer(page, data: data, selected: [], request) { try self.core.creation(options: $0, request: $1) }
    }

    /// One stateless creation rule of `ori-view` (`turn-into`, `heading-level`, `slash`, …), as JSON.
    static func draft(_ request: [String: Any]) -> Any? {
        guard let body = try? JSONSerialization.data(withJSONObject: request), let text = try? viewDraft(request: String(decoding: body, as: UTF8.self)) else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
    }

    /// One event of `ori-view`'s selection machine on the rows as shown, as JSON.
    static func select(_ request: [String: Any]) -> Any? {
        guard let body = try? JSONSerialization.data(withJSONObject: request), let text = try? viewSelect(request: String(decoding: body, as: UTF8.self)) else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(text.utf8))
    }

    /// The rows a dragged row may land between, as `ori-view` answers and `resolveDrop` takes back (the JSON is the answer itself).
    func dragCandidates(_ page: RowPage, data: RowData, key: String) -> (rows: [DropRowInfo], json: String)? {
        guard let answer = placement(page, data: data, ["op": "drag-candidates", "key": key]), let rows = try? JSONDecoder().decode([DropRowInfo].self, from: answer) else { return nil }
        return (rows, String(decoding: answer, as: UTF8.self))
    }

    func resolveDrop(_ candidates: String, gap: Int, depth: Int, page: String) -> DropTargetInfo? {
        guard let text = try? OriEngine.resolveDrop(candidates: candidates, gap: UInt32(gap), requestedDepth: Int32(depth), pagePath: page) else { return nil }
        return try? JSONDecoder().decode(DropTargetInfo.self, from: Data(text.utf8))
    }

    /// The request dropping the row with `key`, or the selected run it belongs to, at `target` makes.
    func dropPlan(_ page: RowPage, data: RowData, key: String, selected: [String], target: DropTargetInfo) -> RowPlacement? {
        var destination: [String: Any] = ["parentPath": target.parentPath, "position": target.position]
        destination["relativeTo"] = target.relativeTo
        return decoded(placement(page, data: data, selected: selected, ["op": "drop", "key": key, "target": destination]))
    }

    func flatDrag(_ page: RowPage, data: RowData, key: String) -> FlatOrder? {
        guard let answer = placement(page, data: data, ["op": "flat-drag", "key": key]) else { return nil }
        return try? JSONDecoder().decode(FlatOrder.self, from: answer)
    }

    func flatDrop(_ page: RowPage, data: RowData, key: String, selected: [String], above: String?, below: String?) -> RowPlacement? {
        decoded(placement(page, data: data, selected: selected, ["op": "flat-drop", "key": key, "above": above ?? NSNull(), "below": below ?? NSNull()]))
    }

    private func decoded(_ answer: Data?) -> RowPlacement? {
        answer.flatMap { try? JSONDecoder().decode(RowPlacement.self, from: $0) }
    }

    private func pageOptions(_ page: RowPage, data: RowData) -> [String: Any] {
        let (path, zoom) = (page.path, page.zoom)
        let today = OriAPI.today
        func keys(_ state: DisclosureState, _ kind: String, _ key: DisclosureKey) -> String? {
            guard data.disclosure[key] == state else { return nil }
            return key.hostKind == "query" ? "query:\(key.hostPath):item:\(key.path)" : "directory:\(key.hostPath):entry:\(key.path)"
        }
        var groupings: [String: [String: Any]] = [:]
        for (page, by) in data.groupings { groupings[page, default: [:]]["by"] = by.rawValue }
        for (page, collapsed) in data.collapsedGroups { groupings[page, default: [:]]["collapsed"] = Array(collapsed) }
        var options: [String: Any] = [
            "path": path, "today": today, "showHidden": data.showHidden, "layout": data.layout,
            "expandedRows": data.disclosure.compactMap { keys(.expanded, "expanded", $0.key) },
            "collapsedHeadings": data.disclosure.compactMap { keys(.folded, "folded", $0.key) },
            "revealedCollections": Array(data.revealed), "revealedFileRows": Array(data.revealedFileRows),
            "groupings": groupings,
            "pendingRemovals": data.removals.isEmpty ? [String: [String]]() : ["removing": data.removals],
        ]
        if let zoom {
            let scope = [["directoryPath": path, "entryPath": zoom.heading, "level": zoom.level] as [String: Any]]
            options["scoped"] = true
            options["zoomStack"] = scope
        }
        return options
    }
}

extension OriRow {
    /// The query the row is a result of, which opening it goes through (NAV-03).
    var query: String? {
        if case .item(let item) = kind { return item.key.query }
        return nil
    }

    init?(raw: [String: Any], data: RowData) {
        guard let key = raw["key"] as? String, let kind = raw["kind"] as? String else { return nil }
        let depth = raw["depth"] as? Int ?? 0
        func text(_ name: String) -> String { raw[name] as? String ?? "" }
        func make(_ kind: Kind) -> OriRow { OriRow(id: key, depth: depth, kind: kind) }
        let directory = text("directoryPath")
        switch kind {
        case "text-item":
            guard let entry = data.listings[directory]?.byPath[text("entryPath")] else { return nil }
            let disclosure = DisclosureKey(hostKind: "directory", hostPath: directory, path: entry.path)
            if let level = raw["headingLevel"] as? Int {
                self = make(.heading(entry, level: level, folded: raw["collapsed"] as? Bool ?? false, key: disclosure))
            } else if raw["asFile"] as? Bool == true {
                self = make(.item(ItemRow(item: entry, entryPath: entry.path, symlink: entry.entryKind == "symlink", key: disclosure, expandable: raw["expandable"] as? Bool ?? false, expanded: false, todo: nil)))
            } else {
                self = make(.text(entry, key: disclosure))
            }
        case "item":
            if raw["commentsOf"] != nil {
                guard let comment = data.comments[text("commentsOf")]?.entries.first(where: { $0.path == text("entryPath") }) else { return nil }
                self = make(.comment(comment))
                return
            }
            guard let ref = raw["item"] as? [String: Any], let item = data.resolve(ref) else { return nil }
            let host = raw["resultOf"] as? String
            let disclosure = DisclosureKey(hostKind: host == nil ? "directory" : "query", hostPath: host ?? directory, path: text("entryPath"))
            let todo = (raw["todo"] as? [String: Any]).map(TodoRowState.init)
            self = make(.item(ItemRow(item: item, entryPath: text("entryPath"), symlink: raw["symlink"] as? Bool ?? false, key: disclosure, expandable: raw["expandable"] as? Bool ?? false, expanded: raw["expanded"] as? Bool ?? false, todo: todo, remove: RowRemove(raw["remove"]))))
        case "filtered": self = make(.filtered)
        case "group": self = make(.group)
        case "loading": self = make(.loading(path: String(key.dropFirst("loading:".count))))
        case "expansion-error": self = make(.failure(path: text("path"), message: text("message")))
        case "detail": self = make(.note(raw["label"] as? String == "" ? text("value") : "\(text("label")): \(text("value"))"))
        case "preview": self = make(.preview)
        case "decision-preview": self = make(.decisionPreview(path: text("path")))
        case "show-more": self = make(.showMore(count: raw["count"] as? Int ?? 0))
        case "comments-heading": self = make(.commentsHeading)
        case "comment-add": self = make(.commentAdd(path: directory))
        case "comments-older": self = make(.commentsOlder(path: directory, count: raw["count"] as? Int ?? 0))
        case "draft": self = make(.draft(type: text("type")))
        default: return nil
        }
    }
}

extension RowData {
    /// The rows expanded on `path`'s page, nested ones too, by row key, each with the path whose contents it shows (a symlink's target). A row only shows its expansion when its host has listed it.
    func expandedPaths(_ path: String) -> [String: String] {
        var expanded: [String: String] = [:]
        var frontier = [path]
        var seen: Set<String> = [path]
        while let host = frontier.popLast() {
            for (key, state) in disclosure where state == .expanded && key.hostPath == host && !key.path.hasSuffix(".ori/comments") {
                let item = key.hostKind == "query" ? queries[host]?.itemByPath[key.path] : listings[host]?.byPath[key.path]
                guard let shown = item?.resolved.path else { continue }
                expanded[key.hostKind == "query" ? "query:\(host):item:\(key.path)" : "directory:\(host):entry:\(key.path)"] = shown
                if seen.insert(shown).inserted { frontier.append(shown) }
            }
        }
        return expanded
    }

    /// The item an `ItemRef` names, as `view.ts` resolves it from what the client holds.
    func resolve(_ ref: [String: Any]) -> OriItem? {
        let path = ref["path"] as? String ?? "", host = ref["host"] as? String ?? ""
        let found: OriItem?
        switch ref["src"] as? String {
        case "store": found = heldItem(path) ?? listings[path]?.directory ?? queries[path]?.query
        case "entry": found = listings[host]?.byPath[path]
        case "child": found = queries[host]?.childByPath[path]
        case "target": found = (listings[host]?.byPath[path] ?? queries[host]?.childByPath[path])?.resolved
        case "result": found = queries[host]?.itemByPath[path]
        default: found = nil
        }
        guard let found else { return nil }
        return (ref["rename"] as? String).map { found.renamed($0) } ?? found
    }
}
enum Dates {
    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    private static func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.calendar = utc
        f.timeZone = utc.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = format
        return f
    }

    /// The local calendar date of an ISO timestamp, or the text itself when it is already a date.
    static func localDate(_ text: String) -> String {
        if text.count == 10 { return text }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: text) ?? ISO8601DateFormatter().date(from: text) else { return String(text.prefix(10)) }
        let local = DateFormatter()
        local.locale = Locale(identifier: "en_US_POSIX")
        local.dateFormat = "yyyy-MM-dd"
        return local.string(from: date)
    }

    /// A group heading for an ISO date: "Today", "Wed, Nov 4", "Nov 12" or "Jan 3, 2027"; other labels pass through.
    static func groupLabel(_ key: String) -> String {
        let parse = formatter("yyyy-MM-dd")
        guard key.count == 10, let date = parse.date(from: key), let today = parse.date(from: OriAPI.today) else { return key }
        let days = utc.dateComponents([.day], from: today, to: date).day ?? 0
        switch days {
        case 0: return "Today"
        case 1: return "Tomorrow"
        case -1: return "Yesterday"
        case 2..<7: return formatter("EEE, MMM d").string(from: date)
        default: return formatter(key.prefix(4) == OriAPI.today.prefix(4) ? "MMM d" : "MMM d, yyyy").string(from: date)
        }
    }
}
