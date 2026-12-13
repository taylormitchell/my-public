import Foundation

/// The calls row commands make, one per endpoint, kept apart from `OriAPI` so parallel steps do not collide.
struct RemovedRecord: Decodable {
    let id: String
    let originalPath: String
}

private struct Removal: Decodable {
    struct Failure: Decodable { let path: String; let error: String }
    let records: [RemovedRecord]?
    let failures: [Failure]
}

private struct SearchResults: Decodable { let items: [OriItem] }

private struct ConfigEnvelope: Encodable {
    struct Favourites: Encodable { let favourites: [String] }
    let patch: Favourites
    let expected: Favourites
}

extension OriAPI {
    enum DisplayMode: String, Encodable { case content, file }
    enum Position: String, Encodable { case above, below, end }

    private struct Scheduling: Encodable { let paths: [String]; let action: String; let asOf: String; let timeZone: String }
    private struct Completing: Encodable { let paths: [String]; let completed: Bool; let asOf: String; let timeZone: String }
    private struct StatusPatch: Encodable { let status: String }
    private struct Patching: Encodable { let paths: [String]; let patch: StatusPatch; let asOf: String; let timeZone: String }
    private struct Removing: Encodable { let paths: [String]; let command = "Remove" }
    private struct Moving: Encodable { let paths: [String]; let parentPath: String?; let relativeTo: String?; let position: Position }
    private struct Reordering: Encodable { let hostKind: String; let hostPath: String; let path: String; let relativeTo: String?; let position: Position }
    private struct ReorderingMany: Encodable { let hostKind: String; let hostPath: String; let paths: [String]; let relativeTo: String?; let position: Position }
    private struct DropGroup: Encodable { let field: String; let key: String }
    private struct Dropping: Encodable { let paths: [String]; let group: DropGroup; let hostKind: String; let hostPath: String; let relativeTo: String?; let position: String; let asOf: String; let timeZone: String }
    private struct Renaming: Encodable { let path: String; let title: String; let field: String }
    private struct Searching: Encodable { let query: String; let limit: Int }
    private struct Displaying: Encodable { let paths: [String]; let display: DisplayMode }

    private func post(_ operation: String, _ body: some Encodable) async throws -> Data {
        try await transport.call(operation, body: JSONEncoder().encode(body))
    }

    func schedule(_ paths: [String], _ pick: SchedulePick) async throws {
        _ = try await post("/todo/schedule-many", Scheduling(paths: paths, action: pick.rawValue, asOf: Self.today, timeZone: Self.timeZone))
    }

    func completeMany(_ paths: [String], completed: Bool) async throws {
        _ = try await post("/todo/complete-many", Completing(paths: paths, completed: completed, asOf: Self.today, timeZone: Self.timeZone))
    }

    func setStatusMany(_ paths: [String], to status: TodoState) async throws {
        _ = try await post("/todo/update-many", Patching(paths: paths, patch: StatusPatch(status: status.rawValue), asOf: Self.today, timeZone: Self.timeZone))
    }

    /// Moves entries to the trash.
    func remove(_ paths: [String]) async throws -> [RemovedRecord] {
        let removal = try JSONDecoder().decode(Removal.self, from: try await post("/remove", Removing(paths: paths)))
        if let failure = removal.failures.first, removal.records?.isEmpty ?? true { throw OriError(message: failure.error) }
        return removal.records ?? []
    }

    /// Remove on rows (ORG-04): what `ori-view` planned for each, as one undo step; answers the notice that names what happened.
    func viewRemove(_ rows: [RemoveRow]) async throws -> String {
        struct RemovingRows: Encodable { let rows: [RemoveRow]; let asOf: String; let timeZone: String }
        struct Removed: Decodable { let message: String; let failures: [Failure]; struct Failure: Decodable { let error: String } }
        let removed = try JSONDecoder().decode(Removed.self, from: try await post("/view/remove", RemovingRows(rows: rows, asOf: Self.today, timeZone: Self.timeZone)))
        if let failure = removed.failures.first { throw OriError(message: failure.error) }
        return removed.message
    }

    /// Move by `ori-view`'s plan (ORI-213), one undo step; answers the notice that names what happened.
    func viewMove(_ rows: [MoveRow], to parent: String) async throws -> String {
        struct Moving: Encodable { let rows: [MoveRow]; let parentPath: String; let position: String; let asOf: String; let timeZone: String }
        struct Moved: Decodable { let message: String }
        return try JSONDecoder().decode(Moved.self, from: try await post("/view/move", Moving(rows: rows, parentPath: parent, position: "end", asOf: Self.today, timeZone: Self.timeZone))).message
    }

    func move(_ paths: [String], to parent: String? = nil, relativeTo: String? = nil, position: Position = .end) async throws {
        if paths.count == 1 {
            struct One: Encodable { let path: String; let parentPath: String?; let relativeTo: String?; let position: Position }
            _ = try await post("/move", One(path: paths[0], parentPath: parent, relativeTo: relativeTo, position: position))
        } else {
            _ = try await post("/move-many", Moving(paths: paths, parentPath: parent, relativeTo: relativeTo, position: position))
        }
    }

    /// Places `paths` in a folder's or query's manual order; `relativeTo` is the entry they go beside.
    func reorder(hostKind: String, hostPath: String, _ paths: [String], relativeTo: String?, _ position: Position) async throws {
        if paths.count == 1 {
            _ = try await post("/reorder", Reordering(hostKind: hostKind, hostPath: hostPath, path: paths[0], relativeTo: relativeTo, position: position))
        } else {
            _ = try await post("/reorder-many", ReorderingMany(hostKind: hostKind, hostPath: hostPath, paths: paths, relativeTo: relativeTo, position: position))
        }
    }

    /// Drops rows on a group of a grouped page: writes the group's value on them and places them (LAY-23).
    func drop(_ drop: RowPlacement.GroupDrop) async throws {
        _ = try await post("/view/drop", Dropping(paths: drop.paths, group: DropGroup(field: drop.group.field, key: drop.group.key), hostKind: drop.hostKind, hostPath: drop.hostPath, relativeTo: drop.relativeTo, position: drop.position, asOf: Self.today, timeZone: Self.timeZone))
    }

    /// Renames an entry and answers its path after the rename.
    @discardableResult
    func rename(_ path: String, to title: String, field: String) async throws -> String? {
        struct Renamed: Decodable { struct Item: Decodable { let path: String }; let item: Item? }
        return try JSONDecoder().decode(Renamed.self, from: try await post("/rename", Renaming(path: path, title: title, field: field))).item?.path
    }

    func search(_ query: String, limit: Int = 40) async throws -> [OriItem] {
        try JSONDecoder().decode(SearchResults.self, from: try await post("/search", Searching(query: query, limit: limit))).items
    }

    func setDisplay(_ paths: [String], to display: DisplayMode) async throws {
        _ = try await post("/display/set", Displaying(paths: paths, display: display))
    }

    func saveFavourites(_ favourites: [String], expected: [String]) async throws {
        _ = try await post("/settings/update", ConfigEnvelope(patch: .init(favourites: favourites), expected: .init(favourites: expected)))
    }

    /// A call whose body or answer is JSON the shared rules built (clipboard entries, placements), so it has no Swift type.
    private func raw(_ operation: String, _ body: [String: Any]) async throws -> Any {
        let data = try await transport.call(operation, body: JSONSerialization.data(withJSONObject: body))
        return (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) ?? NSNull()
    }

    /// Cut by `ori-view`'s Delete plan (CLP-08): entries go to the trash and the clipboard keeps each with its trash identity, so Paste brings it back;
    /// a query match is taken off the page and the clipboard keeps a link to it. Answers the entries and the notice.
    func cut(_ rows: [RemoveRow]) async throws -> ([[String: Any]], String) {
        let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(rows))
        let answer = try await raw("/view/remove", ["rows": encoded, "command": "Cut", "asOf": Self.today, "timeZone": Self.timeZone]) as? [String: Any] ?? [:]
        let trashPaths = Dictionary(((answer["results"] as? [[String: Any]]) ?? []).compactMap { result in (result["path"] as? String).map { ($0, result["trashPath"] as? String ?? "") } }, uniquingKeysWith: { first, _ in first })
        let records = (answer["records"] as? [[String: Any]]) ?? []
        let entries: [[String: Any]] = rows.compactMap { row in
            if let path = row.unmatch?.path { return ["kind": "entry", "path": path, "targetPath": path, "paste": "link"] }
            guard let path = row.delete, let record = records.first(where: { $0["originalPath"] as? String == path }), let id = record["id"] as? String else { return nil }
            return ["kind": "cut-entry", "path": path, "trashPath": trashPaths[path] ?? "", "recordId": id]
        }
        if entries.isEmpty, let failure = (answer["failures"] as? [[String: Any]])?.first?["error"] as? String { throw OriError(message: failure) }
        return (entries, answer["message"] as? String ?? "Cut")
    }

    /// Pastes the clipboard at a spot `ori-view` chose (PLC-02, CLP-06): cut entries come back from the trash, anything else is copied, or linked with `asLink`.
    func paste(_ entries: [[String: Any]], at spot: [String: Any], asLink: Bool) async throws {
        let parent = spot["directoryPath"] as? String ?? ""
        let relativeTo = spot["relativeTo"] as? String
        let position = spot["position"] as? String ?? "end"
        if entries.allSatisfy({ $0["kind"] as? String == "cut-entry" }) {
            var placement: [String: Any] = ["parentPath": parent]
            if let relativeTo { placement[position == "above" ? "beforePath" : "afterPath"] = relativeTo }
            _ = try await raw("/trash/paste-cut-many", ["entries": entries.compactMap { $0["recordId"].map { ["id": $0] } }, "placement": placement])
            return
        }
        let items: [[String: Any]] = entries.map { entry in
            var item = entry
            if entry["kind"] as? String == "entry" { item["paste"] = asLink ? "link" : entry["paste"] ?? "copy" }
            return item
        }
        var body: [String: Any] = ["parentPath": parent, "items": items, "position": position]
        if let relativeTo { body["relativeTo"] = relativeTo }
        _ = try await raw("/paste", body)
    }

    func moveAndLeaveLinks(_ paths: [String], to parent: String) async throws {
        _ = try await raw("/move-and-leave-links", ["paths": paths, "parentPath": parent, "position": "end"])
    }

    /// Makes text items todos, each checked against the version read (CLP-08's convert, NEW-06).
    func convertToTodos(_ paths: [String]) async throws {
        var entries: [[String: Any]] = []
        for path in paths {
            guard let hash = try await readSource(path).contentHash else { throw OriError(message: "Could not verify /\(path)") }
            entries.append(["path": path, "expectedHash": hash])
        }
        _ = try await raw("/file/convert-to-todos", ["entries": entries, "asOf": Self.today, "timeZone": Self.timeZone])
    }

    func removeQuery(_ path: String) async throws {
        _ = try await raw("/query/remove", ["path": path])
    }

    func clearQueryOrder(_ path: String) async throws {
        _ = try await raw("/query/order/clear", ["path": path])
    }
}
