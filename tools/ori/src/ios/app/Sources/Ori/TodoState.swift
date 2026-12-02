import Foundation
import OriEngine

/// The display states of a todo (TDO-02). `ori-view` decides which one an item shows and what it is called; Swift only names the cases it draws.
enum TodoState: String {
    case ready, backlog, active, review, blocked, scheduled, done, closed

    var isFinished: Bool { self == .done || self == .closed }

    private static let labels: [String: String] = (try? JSONSerialization.jsonObject(with: Data(viewStateLabels().utf8)) as? [String: String]) ?? [:]

    var label: String { Self.labels[rawValue] ?? rawValue }
}

enum AgentState: String {
    case working, watching, permission, question, failed
}

/// What `ori-view` says a todo shows: its display state, the agent state that replaces it, and dimming. The rules live in Rust (TDO-02); Swift draws these.
struct TodoRowState: Hashable {
    let display: String
    let label: String
    let agent: String?
    let agentLabel: String?
    let title: String
    let deferred: Bool

    init(_ json: [String: Any]) {
        display = json["display"] as? String ?? "ready"
        label = json["label"] as? String ?? ""
        agent = json["agent"] as? String
        agentLabel = json["agentLabel"] as? String
        title = json["title"] as? String ?? ""
        deferred = json["deferred"] as? Bool ?? false
    }

    var state: TodoState { TodoState(rawValue: display) ?? .ready }
    var agentState: AgentState? { agent.flatMap(AgentState.init(rawValue:)) }
}

/// The display state of items that sit outside a page's rows (favourites, search results, details), asked of `ori-view` once per distinct item.
private final class ItemStates: @unchecked Sendable {
    static let shared = ItemStates()

    private let lock = NSLock()
    private var cache: [OriItem: TodoRowState] = [:]
    private var day = ""

    func state(of item: OriItem) -> TodoRowState? {
        let today = OriAPI.today
        lock.lock()
        defer { lock.unlock() }
        if day != today { cache = [:]; day = today }
        if let known = cache[item] { return known }
        guard let body = try? JSONEncoder().encode([item]),
              let text = try? viewItemStates(items: String(decoding: body, as: UTF8.self), today: today),
              let states = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]],
              let todo = states.first?["todo"] as? [String: Any] else { return nil }
        let state = TodoRowState(todo)
        cache[item] = state
        return state
    }
}

extension OriItem {
    var isTodo: Bool { type == "todo" }

    /// The todo's state as `ori-view` computes it, for an item shown outside a page's rows.
    var todoRow: TodoRowState? { isTodo ? ItemStates.shared.state(of: self) : nil }

    var todoState: TodoState { todoRow?.state ?? .ready }

    /// The agent state that shows in the glyph in place of the todo's own (TDO-02).
    var agentState: AgentState? { todoRow?.agentState }

    var repeats: Bool { frontmatter["schedule"]?["repeat"]?.string != nil }
}
