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

/// A link's thing as `/get` returns it: its address and title, and the provider's live details.
struct OriAssigneeDetail: Decodable, Hashable {
    let uri: String
    let title: String?
    let details: OriLinkDetails?

    var label: String { title?.trimmed ?? details?.title?.trimmed ?? uri }
    var state: String { details?.state ?? "unknown" }
    var stateLabel: String { details?.display ?? "Unavailable" }
}

/// A todo as the Details sheet and the page header read it: the listed item plus what only `/get` carries about its blocker and assignee.
struct TodoDetail: Decodable, Hashable {
    private enum Keys: String, CodingKey { case blocker, assignee, linkItems, linkDetails }

    let item: OriItem
    let blocker: OriBlocker?
    let assignee: OriAssigneeDetail?
    let linkItems: [OriAssigneeDetail]
    /// What a provider says of the todo's `url` or first recognised link.
    let linkDetails: OriLinkDetails?

    init(from decoder: Decoder) throws {
        item = try OriItem(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        blocker = try c.decodeIfPresent(OriBlocker.self, forKey: .blocker)
        assignee = try c.decodeIfPresent(OriAssigneeDetail.self, forKey: .assignee)
        linkItems = try c.decodeIfPresent([OriAssigneeDetail].self, forKey: .linkItems) ?? []
        linkDetails = try c.decodeIfPresent(OriLinkDetails.self, forKey: .linkDetails)
    }

    /// Every provider's details the item carries, each thing once: its own link, its assignee, its URL's, then its other links'.
    var allDetails: [OriLinkDetails] {
        var seen = Set<String>()
        return ([item.linkDetails, assignee?.details, linkDetails] + linkItems.map(\.details)).compactMap { $0 }.filter { seen.insert($0.uri).inserted }
    }

    /// The Links field's links as the field shows and opens them: sessions by their live title (`ori-view`'s `field_links`).
    var fieldLinks: [FieldLink] {
        guard case .array(let links)? = item.frontmatter["links"] else { return [] }
        return OriEngine.fieldLinks(links: links.compactMap(\.string), titles: linkItems.map { LinkMetadata(key: $0.uri, value: $0.title ?? "") })
    }

    var path: String { item.path }
    var label: String { item.label }
    var id: String? { item.frontmatter["id"]?.string }
}

/// A thing a provider's search found, which Link from and Assign can pick.
struct OriLinkResult: Decodable, Hashable, Identifiable {
    let provider: String
    let uri: String
    let title: String
    let subtitle: String?
    let state: String?
    let stateLabel: String?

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
    /// An author that is a link to a thing a provider knows, such as an agent session, opens there.
    var authorIsSession: Bool { author?.contains("://") == true }
}

struct OriCommentPage: Decodable {
    let total: Int
    let entries: [OriComment]
}

extension OriAPI {
    private struct SearchRequest: Encodable { let query: String; let limit: Int }
    private struct TodosRequest: Encodable { let paths: [String]; let patch: TodoPatch; let asOf: String; let timeZone: String }
    private struct QuickRequest: Encodable { let paths: [String]; let action: String; let asOf: String; let timeZone: String }
    private struct CommentsRequest: Encodable { let path: String; let limit: Int?; let offset: Int? }
    private struct AddCommentRequest: Encodable { let path: String; let body: String; let summary: String?; let tag: String?; let about: String? }
    private struct UpdateCommentRequest: Encodable { let path: String; let summary: PatchValue?; let body: String? }
    private struct RemoveRequest: Encodable { let paths: [String] }
    private struct Items<Item: Decodable>: Decodable { let items: [Item] }
    private struct LinkSearch: Encodable { let provider: String?; let send: Bool?; let query: String; let limit: Int }
    private struct LinkResults: Decodable { let results: [OriLinkResult] }
    private struct LinkSend: Encodable { let uri: String; let text: String }
    private struct LinkRead: Encodable { let uri: String; let at: Double }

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

    // MARK: Links

    func searchLinks(_ query: String, provider: String? = nil, send: Bool = false) async throws -> [OriLinkResult] {
        let found: LinkResults = try await post("/link/search", LinkSearch(provider: provider, send: send ? true : nil, query: query, limit: 30))
        return found.results
    }

    func sendToLink(_ uri: String, text: String) async throws {
        try await send("/link/send", LinkSend(uri: uri, text: text))
    }

    func markLinkRead(_ uri: String, at: Double) async throws {
        try await send("/link/mark-read", LinkRead(uri: uri, at: at))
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
