import Foundation
import OriEngine

/// A value in a todo patch or comment request, where `null` clears a field and is different from leaving it out.
enum PatchValue: Encodable {
    case null, string(String), strings([String]), object([String: PatchValue])

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .string(let s): try c.encode(s)
        case .strings(let s): try c.encode(s)
        case .object(let o): try c.encode(o)
        }
    }
}

typealias TodoPatch = [String: PatchValue]

struct OriBlocker: Decodable, Hashable {
    let id: String
    let path: String
    let title: String?
    let terminal: Bool

    var label: String { title?.trimmed ?? (path as NSString).lastPathComponent }
}

/// The assignee as `/get` returns it: the session's address and title, and its live state.
struct OriAssigneeDetail: Decodable, Hashable {
    struct Session: Decodable, Hashable {
        struct Reply: Decodable, Hashable { let state: String }
        let availability: String
        let state: String
        let activity: String?
        let serverId: String?
        let reply: Reply?
    }

    let uri: String
    let title: String?
    let session: Session?

    var label: String { title?.trimmed ?? uri }
    var sessionId: String? { uri.components(separatedBy: "/").last.flatMap { $0.hasPrefix("ses_") ? $0 : nil } }
    /// The state the session shows: an unread reply shows as the state it returns to.
    var state: String { session.map { $0.state == "replied" ? $0.reply?.state ?? "idle" : $0.state } ?? "unknown" }
    var stateLabel: String { session?.availability == "available" ? session?.activity?.trimmed ?? state.capitalized : "Unavailable" }
}

/// A todo as the Details sheet and the page header read it: the listed item plus what only `/get` carries about its blocker and assignee.
struct TodoDetail: Decodable, Hashable {
    private enum Keys: String, CodingKey { case blocker, assignee, sessionLinks }

    let item: OriItem
    let blocker: OriBlocker?
    let assignee: OriAssigneeDetail?
    let sessionLinks: [OriAssigneeDetail]

    init(from decoder: Decoder) throws {
        item = try OriItem(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        blocker = try c.decodeIfPresent(OriBlocker.self, forKey: .blocker)
        assignee = try c.decodeIfPresent(OriAssigneeDetail.self, forKey: .assignee)
        sessionLinks = try c.decodeIfPresent([OriAssigneeDetail].self, forKey: .sessionLinks) ?? []
    }

    /// The Links field's links as the field shows and opens them: sessions by their live title (`ori-view`'s `field_links`).
    var fieldLinks: [FieldLink] {
        guard case .array(let links)? = item.frontmatter["links"] else { return [] }
        return OriEngine.fieldLinks(links: links.compactMap(\.string), sessions: sessionLinks.map { LinkMetadata(key: $0.uri, value: $0.title ?? "") })
    }

    var path: String { item.path }
    var label: String { item.label }
    var id: String? { item.frontmatter["id"]?.string }
}

struct OriSessionSummary: Decodable, Hashable, Identifiable {
    let serverId: String
    let sessionId: String
    let uri: String
    let title: String
    let directory: String
    let state: String

    var id: String { uri }
}

struct OriComment: Decodable, Hashable, Identifiable {
    let path: String
    let name: String
    let directoryPath: String
    let createdAt: String?
    let summary: String?
    let title: String?
    let author: String?
    let authorTitle: String?
    let tag: String?
    let about: String?
    let body: String

    var id: String { path }
    var label: String { title?.trimmed ?? name }
    var authorLabel: String? { author == nil ? nil : authorTitle?.trimmed ?? author }
    var authorIsSession: Bool { author?.hasPrefix("opencode://") == true }
}

struct OriCommentPage: Decodable {
    let total: Int
    let entries: [OriComment]
}

enum MessageTarget {
    case session(serverId: String, sessionId: String)
    case new(serverId: String)
}

struct OriMessageResult: Decodable {
    let sessionId: String
    let uri: String
    let assigned: Bool
}

extension OriAPI {
    private struct SearchRequest: Encodable { let query: String; let limit: Int }
    private struct TodosRequest: Encodable { let paths: [String]; let patch: TodoPatch; let asOf: String; let timeZone: String }
    private struct QuickRequest: Encodable { let paths: [String]; let action: String; let asOf: String; let timeZone: String }
    private struct CommentsRequest: Encodable { let path: String; let limit: Int?; let offset: Int? }
    private struct AddCommentRequest: Encodable { let path: String; let body: String; let summary: String?; let tag: String?; let about: String? }
    private struct UpdateCommentRequest: Encodable { let path: String; let summary: PatchValue?; let body: String? }
    private struct RemoveRequest: Encodable { let paths: [String] }
    private struct MessageRequest: Encodable {
        struct Target: Encodable { let kind: String; let serverId: String; let sessionId: String? }
        let path: String; let text: String; let target: Target
    }
    private struct Items<Item: Decodable>: Decodable { let items: [Item] }
    private struct Sessions: Decodable { let sessions: [OriSessionSummary] }
    private struct Servers: Decodable { let opencodeServers: [String] }

    private func post<Request: Encodable, Response: Decodable>(_ operation: String, _ request: Request) async throws -> Response {
        try JSONDecoder().decode(Response.self, from: try await transport.call(operation, body: JSONEncoder().encode(request)))
    }

    private func send<Request: Encodable>(_ operation: String, _ request: Request) async throws {
        _ = try await transport.call(operation, body: JSONEncoder().encode(request))
    }

    // MARK: Todos

    func todo(_ path: String) async throws -> TodoDetail {
        try await post("/get", ["path": path])
    }

    func updateTodos(_ paths: [String], _ patch: TodoPatch) async throws {
        try await send("/todo/update-many", TodosRequest(paths: paths, patch: patch, asOf: Self.today, timeZone: Self.timeZone))
    }

    func scheduleTodos(_ paths: [String], _ action: QuickSchedule) async throws {
        try await send("/todo/schedule-many", QuickRequest(paths: paths, action: action.rawValue, asOf: Self.today, timeZone: Self.timeZone))
    }

    func searchTodos(_ query: String) async throws -> [OriItem] {
        let found: Items<OriItem> = try await post("/search", SearchRequest(query: query, limit: 40))
        return found.items.filter { $0.isTodo }
    }

    // MARK: Agents

    func opencodeServers() async throws -> [String] {
        try JSONDecoder().decode(Servers.self, from: try await transport.get("/config")).opencodeServers
    }

    func searchSessions(_ query: String) async throws -> [OriSessionSummary] {
        let found: Sessions = try await post("/opencode/sessions/search", SearchRequest(query: query, limit: 30))
        return found.sessions
    }

    func messageAgent(_ path: String, text: String, to target: MessageTarget) async throws -> OriMessageResult {
        let wire: MessageRequest.Target
        switch target {
        case .session(let serverId, let sessionId): wire = .init(kind: "session", serverId: serverId, sessionId: sessionId)
        case .new(let serverId): wire = .init(kind: "new", serverId: serverId, sessionId: nil)
        }
        return try await post("/opencode/message-agent", MessageRequest(path: path, text: text, target: wire))
    }

    // MARK: Comments

    func comments(_ path: String, limit: Int? = nil, offset: Int? = nil) async throws -> OriCommentPage {
        try await post("/comments/list", CommentsRequest(path: path, limit: limit, offset: offset))
    }

    func comment(_ path: String) async throws -> OriComment {
        try await post("/comments/get", ["path": path])
    }

    func addComment(to path: String, body: String, summary: String?, tag: String?, about: String?) async throws {
        try await send("/comments/add", AddCommentRequest(path: path, body: body, summary: summary, tag: tag, about: about))
    }

    func updateComment(_ path: String, summary: String?, body: String) async throws {
        try await send("/comments/update", UpdateCommentRequest(path: path, summary: summary.map(PatchValue.string) ?? .null, body: body))
    }

    func removeComment(_ path: String) async throws {
        try await send("/remove", RemoveRequest(paths: [path]))
    }
}

enum QuickSchedule: String, CaseIterable {
    case today, tomorrow, thisWeekend = "this-weekend", nextWeek = "next-week", later
}
