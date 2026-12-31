import Foundation

enum JSONValue: Codable, Hashable {
    case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }

    subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }

    var string: String? {
        if case .string(let s) = self, !s.isEmpty { return s }
        return nil
    }
}

/// A provider's live account of the thing a link names, as the server puts it on every link object (`details`); the clients draw it the same whichever plugin made it.
struct OriLinkDetails: Codable, Hashable {
    struct Badge: Codable, Hashable { let label: String; let tone: String? }
    struct Action: Codable, Hashable { let label: String; let url: String }
    struct Unread: Codable, Hashable { let at: Double; let label: String }

    let provider: String
    let uri: String
    let title: String?
    let state: String
    let stateLabel: String?
    let subtitle: String?
    let badges: [Badge]?
    let open: String?
    let actions: [Action]?
    let unread: Unread?
    let source: String?
    let unavailable: String?
    let updatedAt: String?
    let error: String?

    /// What the chip says: the provider's label, or the state's name; "Unavailable" when the provider cannot reach it.
    var display: String { unavailable != nil ? "Unavailable" : stateLabel?.trimmed ?? state.capitalized }
    /// What a refresh watches for a change in.
    var signal: [String?] { [state, stateLabel, title, unavailable, unread.map { "\($0.at)" }] }
}

extension JSONValue {
    func decoded<Value: Decodable>(_ type: Value.Type = Value.self) -> Value? {
        (try? JSONEncoder().encode(self)).flatMap { try? JSONDecoder().decode(Value.self, from: $0) }
    }
}

extension OriItem {
    /// The details of the item's own link, when a provider recognises it.
    var linkDetails: OriLinkDetails? { link?["details"]?.decoded() }

    /// What a refresh watches: the assignee's and the item's own link's details.
    /// Whether a provider might know something the item names: a link file that is not an Ori heading, or a todo's `url` or `links`. Its details are asked for from my-pc (`LinkHydration`) and shown when they come.
    var namesLink: Bool {
        if type == "link" { return link?["uri"]?.string.map { !$0.hasPrefix("ori:") } ?? false }
        if frontmatter["url"]?.string != nil { return true }
        if case .array(let links)? = frontmatter["links"] { return !links.isEmpty }
        return false
    }

    var liveDetails: LiveDetails? {
        let own = linkDetails
        return assignee?.details == nil && own == nil ? nil : LiveDetails(assignee: assignee?.details?.signal, link: own?.signal)
    }
}

struct LiveDetails: Equatable {
    let assignee: [String?]?
    let link: [String?]?
    static let empty = LiveDetails(assignee: nil, link: nil)
}

struct OriAssignee: Codable, Hashable {
    let uri: String?
    let target: JSONValue?
    let title: String?
    let details: OriLinkDetails?
}

struct OriTarget: Codable, Hashable {
    let path: String
    let name: String
    let type: String
    let entryKind: String
    let title: String?
    let frontmatter: [String: JSONValue]
    var blocker: OriBlocker? = nil
}

/// An item as /list and /get return it; only the fields the screens read.
struct OriItem: Codable, Identifiable, Hashable {
    let path: String
    let name: String
    let type: String
    let entryKind: String
    let targetPath: String?
    let title: String?
    let frontmatter: [String: JSONValue]
    let assignee: OriAssignee?
    let hasChildren: Bool
    let editableSource: Bool
    let activityAt: String?
    let link: JSONValue?
    let isResult: Bool?
    let presentationKind: String?
    let renderedText: String?
    let rawText: String?
    let target: OriTarget?
    /// The todo this one waits on, as the service or the engine sends it; `ori-view` reads it to say whether the todo is blocked.
    var blocker: OriBlocker? = nil

    var id: String { path }
}

struct OriListing: Decodable {
    let directory: OriItem
    let entries: [OriItem]
    let hiddenPaths: [String]
    let filteredPaths: [String]
    let truncated: Bool
    /// What the saved view asks that this engine cannot do yet, as a small notice rather than an error.
    let notices: [String]
    /// The entries by path, which a page's rows look up one by one.
    let byPath: [String: OriItem]

    private enum CodingKeys: String, CodingKey { case directory, entries, hiddenPaths, filteredPaths, truncated, notices }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        directory = try c.decode(OriItem.self, forKey: .directory)
        entries = try c.decode([OriItem].self, forKey: .entries)
        hiddenPaths = try c.decodeIfPresent([String].self, forKey: .hiddenPaths) ?? []
        filteredPaths = try c.decodeIfPresent([String].self, forKey: .filteredPaths) ?? []
        truncated = try c.decodeIfPresent(Bool.self, forKey: .truncated) ?? false
        notices = try c.decodeIfPresent([String].self, forKey: .notices) ?? []
        byPath = Dictionary(entries.map { ($0.path, $0) }) { first, _ in first }
    }
}

/// A query as /query/get answers: its item, its own entries and its results.
struct OriQuery: Decodable {
    let query: OriItem
    let children: [OriItem]
    let items: [OriItem]
    let childByPath: [String: OriItem]
    let itemByPath: [String: OriItem]
    let notices: [String]

    private enum CodingKeys: String, CodingKey { case query, children, items, notices }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        query = try c.decode(OriItem.self, forKey: .query)
        children = try c.decode([OriItem].self, forKey: .children)
        items = try c.decode([OriItem].self, forKey: .items)
        notices = try c.decodeIfPresent([String].self, forKey: .notices) ?? []
        childByPath = Dictionary(children.map { ($0.path, $0) }) { first, _ in first }
        itemByPath = Dictionary(items.map { ($0.path, $0) }) { first, _ in first }
    }
}

struct OriConfig: Decodable {
    let workspaceRoot: String
    let favourites: [String]
}

struct OriFileContent: Decodable {
    let content: String?
    let mediaType: String
    let size: Int
    let truncated: Bool
}

/// Where a disclosure is kept: the entry's own listing (`directory`) or the query that listed it as a result (`query`), as the web client keys it.
struct DisclosureKey: Hashable {
    let hostKind: String
    let hostPath: String
    let path: String

    /// The query a row is a result of, which opening it goes through (NAV-03).
    var query: String? { hostKind == "query" ? hostPath : nil }
}

enum DisclosureState: Equatable {
    case expanded, folded
}

private struct DisclosureEntry: Codable {
    let hostKind: String
    let hostPath: String
    let path: String
    var expanded: Bool? = nil
    var folded: Bool? = nil
}

private struct ViewState: Decodable {
    let entries: [DisclosureEntry]
}

struct OriAPI: Sendable {
    let transport: OriTransport

    private struct ListRequest: Encodable { let path: String; let includeHidden = true; let asOf: String; let timeZone: String }
    private struct CompleteRequest: Encodable { let path: String; let completed: Bool; let asOf: String; let timeZone: String }
    private struct StatusRequest: Encodable {
        struct Patch: Encodable { let status: String }
        let path: String; let patch: Patch; let asOf: String; let timeZone: String
    }
    private struct PathRequest: Encodable { let path: String }
    private struct PollRequest: Encodable { let after: Int? }
    private struct DisclosureUpdate: Encodable { let entries: [DisclosureEntry] }
    private struct Poll: Decodable { let revision: Int; let changed: Bool }
    private struct LivePaths: Encodable { let paths: [String] }
    private struct LiveItems: Decodable { let items: [OriItem] }

    func list(_ path: String) async throws -> OriListing {
        try await call("/list", ListRequest(path: path, asOf: Self.today, timeZone: Self.timeZone))
    }

    func get(_ path: String) async throws -> OriItem {
        try await call("/get", PathRequest(path: path))
    }

    func config() async throws -> OriConfig {
        try JSONDecoder().decode(OriConfig.self, from: try await configData())
    }

    func configData() async throws -> Data {
        try await transport.get("/config")
    }

    func readFile(_ path: String) async throws -> OriFileContent {
        try await call("/fs/read", PathRequest(path: path))
    }

    func complete(_ path: String, completed: Bool) async throws {
        _ = try await transport.call("/todo/complete", body: JSONEncoder().encode(CompleteRequest(path: path, completed: completed, asOf: Self.today, timeZone: Self.timeZone)))
    }

    func setStatus(_ path: String, to status: TodoState) async throws {
        _ = try await transport.call("/todo/update", body: JSONEncoder().encode(StatusRequest(path: path, patch: .init(status: status.rawValue), asOf: Self.today, timeZone: Self.timeZone)))
    }

    /// The change cursor: `changed` is true when another client has written since `after`.
    func poll(after: Int?) async throws -> (revision: Int, changed: Bool) {
        let poll: Poll = try await call("/changes/poll", PollRequest(after: after))
        return (poll.revision, poll.changed)
    }

    /// The items again with their link details asked afresh (`/live`); the web asks it every 5 seconds for what it shows.
    func live(_ paths: [String]) async throws -> [OriItem] {
        let live: LiveItems = try await call("/live", LivePaths(paths: paths))
        return live.items
    }

    /// A read `ori-store` asks for, with this device's date for listings and queries.
    func read(_ route: String, body: Data) async throws -> Data {
        if route == "/view-state" { return try await transport.get(route) }
        guard route == "/list" || route == "/query/get", var fields = try JSONSerialization.jsonObject(with: body) as? [String: Any] else { return try await transport.call(route, body: body) }
        fields["asOf"] = Self.today
        fields["timeZone"] = Self.timeZone
        return try await transport.call(route, body: JSONSerialization.data(withJSONObject: fields))
    }

    /// Shared disclosure (DIS-01) in a `/view-state` answer: what every client has expanded or folded.
    static func disclosure(_ data: Data) -> [DisclosureKey: DisclosureState] {
        guard let state = try? JSONDecoder().decode(ViewState.self, from: data) else { return [:] }
        return Dictionary(state.entries.compactMap { entry in
            let key = DisclosureKey(hostKind: entry.hostKind, hostPath: entry.hostPath, path: entry.path)
            if entry.expanded == true { return (key, DisclosureState.expanded) }
            return entry.folded == true ? (key, DisclosureState.folded) : nil
        }, uniquingKeysWith: { _, last in last })
    }

    /// Records that the user opened this item's page, for its `openedAt` on every device.
    func opened(_ path: String) async throws {
        _ = try await transport.call("/opened", body: JSONEncoder().encode(["path": path, "device": Workspace.device]))
    }

    func setDisclosure(_ key: DisclosureKey, to state: DisclosureState?) async throws {
        let entry = DisclosureEntry(hostKind: key.hostKind, hostPath: key.hostPath, path: key.path, expanded: state == .expanded, folded: state == .folded)
        _ = try await transport.call("/view-state/update", body: JSONEncoder().encode(DisclosureUpdate(entries: [entry])))
    }

    private func call<Request: Encodable, Response: Decodable>(_ operation: String, _ request: Request) async throws -> Response {
        let data = try await transport.call(operation, body: JSONEncoder().encode(request))
        return try JSONDecoder().decode(Response.self, from: data)
    }

    static var timeZone: String { TimeZone.current.identifier }

    static var today: String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }
}
