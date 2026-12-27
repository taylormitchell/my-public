import Foundation

/// One region or part of a page's screen as `ori-view`'s `screen` answers it (`src/client/screen-types.ts` is the same shape for web): which parts a row has, in the order they are drawn, and what a press on each runs. The client decides only how a part looks.
struct ScreenNode: Decodable {
    enum Component: String, Decodable {
        case page, glyph, field, contents, item, gutter, label, fold, chip, disclosure, comments, preview
        case identityLine = "identity-line"
        case metadataDrawer = "metadata-drawer"
        case addControl = "add-control"
        case dragHandle = "drag-handle"
        case openControl = "open-control"
        case groupHeading = "group-heading"
        case filteredRow = "filtered-row"
        case ghostRow = "ghost-row"
    }

    /// What a press on a part does, with the target it acts on.
    enum Action: Decodable {
        case completeTodo(path: String), openItem(path: String), expand(key: String), foldSection(key: String), zoomSection(key: String)
        case collapseGroup(key: String), revealFiltered(collection: String), toggleComments(path: String), toggleMetadata(path: String, place: String)
        case insertBelow(key: String), addFieldBeside(key: String), addInside(key: String), addComment(path: String), showMoreLines(key: String)
        case rowMenu(key: String), fieldMenu(key: String), statusMenu(key: String)
        case editText(key: String), editField(key: String, name: String), rename(key: String), openChip(key: String, index: Int), openLocation(path: String)
        case retryCreate(id: String)

        /// The action without its target, whose key can hold a heading's words.
        var name: String { String(describing: self).prefix { $0 != "(" }.description }

        private enum Keys: String, CodingKey { case kind, path, key, collection, place, name, index, id }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            let kind = try c.decode(String.self, forKey: .kind)
            func path() throws -> String { try c.decode(String.self, forKey: .path) }
            func key() throws -> String { try c.decode(String.self, forKey: .key) }
            switch kind {
            case "complete-todo": self = .completeTodo(path: try path())
            case "open-item": self = .openItem(path: try path())
            case "expand": self = .expand(key: try key())
            case "fold-section": self = .foldSection(key: try key())
            case "zoom-section": self = .zoomSection(key: try key())
            case "collapse-group": self = .collapseGroup(key: try key())
            case "reveal-filtered": self = .revealFiltered(collection: try c.decode(String.self, forKey: .collection))
            case "toggle-comments": self = .toggleComments(path: try path())
            case "toggle-metadata": self = .toggleMetadata(path: try path(), place: try c.decode(String.self, forKey: .place))
            case "insert-below": self = .insertBelow(key: try key())
            case "add-field-beside": self = .addFieldBeside(key: try key())
            case "add-inside": self = .addInside(key: try key())
            case "add-comment": self = .addComment(path: try path())
            case "show-more-lines": self = .showMoreLines(key: try key())
            case "row-menu": self = .rowMenu(key: try key())
            case "field-menu": self = .fieldMenu(key: try key())
            case "status-menu": self = .statusMenu(key: try key())
            case "edit-text": self = .editText(key: try key())
            case "edit-field": self = .editField(key: try key(), name: try c.decode(String.self, forKey: .name))
            case "rename": self = .rename(key: try key())
            case "open-chip": self = .openChip(key: try key(), index: try c.decode(Int.self, forKey: .index))
            case "open-location": self = .openLocation(path: try path())
            case "retry-create": self = .retryCreate(id: try c.decode(String.self, forKey: .id))
            default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown screen action \(kind)")
            }
        }
    }

    /// A chip as the tree carries it: what it reads and whether it shows without hover.
    struct Chip: Decodable {
        let kind: String
        let text: String
        let title: String?
        let standing: Bool
    }

    let component: Component?
    /// A part that is no component of its own, such as a failed draft's or edit's `failure`.
    let part: String?
    let variants: [String: String]
    let action: Action?
    let key: String?
    /// What the row is drawn as when that differs from `key`: the id of the draft it was (`compose.rs`).
    let id: String?
    let text: String?
    let level: Int?
    let chip: Chip?
    let label: String?
    let count: Int?
    let collapsed: Bool
    let revealed: Bool
    let line: String?
    let children: [ScreenNode]

    private enum Keys: String, CodingKey { case component, part, variants, action, key, id, text, level, chip, label, count, collapsed, revealed, line, children }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        component = try c.decodeIfPresent(Component.self, forKey: .component)
        part = try c.decodeIfPresent(String.self, forKey: .part)
        variants = try c.decodeIfPresent([String: String].self, forKey: .variants) ?? [:]
        action = try c.decodeIfPresent(Action.self, forKey: .action)
        key = try c.decodeIfPresent(String.self, forKey: .key)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        text = try c.decodeIfPresent(String.self, forKey: .text)
        level = try c.decodeIfPresent(Int.self, forKey: .level)
        chip = try c.decodeIfPresent(Chip.self, forKey: .chip)
        label = try c.decodeIfPresent(String.self, forKey: .label)
        count = try c.decodeIfPresent(Int.self, forKey: .count)
        collapsed = try c.decodeIfPresent(Bool.self, forKey: .collapsed) ?? false
        revealed = try c.decodeIfPresent(Bool.self, forKey: .revealed) ?? false
        line = try c.decodeIfPresent(String.self, forKey: .line)
        children = try c.decodeIfPresent([ScreenNode].self, forKey: .children) ?? []
    }

    func part(_ component: Component) -> ScreenNode? { children.first { $0.component == component } }

    /// What a todo's glyph node says to draw (TDO-02): its display state, or the agent state that shows in its place, and the provider's mark.
    var todoGlyph: (state: TodoState, agent: AgentState?, mark: LinkMark?)? {
        guard component == .glyph, variants["type"] == "todo" else { return nil }
        let named = variants["state"] ?? ""
        let agent = named.hasPrefix("agent-") ? AgentState(rawValue: String(named.dropFirst("agent-".count))) : nil
        return (agent == nil ? TodoState(rawValue: named) ?? .ready : .ready, agent, variants["mark"].flatMap(LinkMark.init(rawValue:)))
    }

    /// The text a row's label draws: `settled`, or the committed text while an edit of it saves or failed (ORI-217).
    func label(or settled: String) -> String {
        ["saving", "failed"].contains(variants["state"]) ? part(.label)?.text ?? settled : settled
    }

    /// The parts before the label, the label, and the parts after it, which is how a row's line is arranged.
    var arrangement: (leading: [ScreenNode], label: ScreenNode?, trailing: [ScreenNode]) {
        guard let at = children.firstIndex(where: { $0.component == .label }) else { return (children, nil, []) }
        return (Array(children[..<at]), children[at], Array(children[(at + 1)...]))
    }

    /// The accessibility identifier a part carries, by its component and variants.
    func identifier(label: String) -> String? {
        switch component {
        case .chip: return "chip-\(variants["kind"] ?? "")"
        case .glyph where variants["type"] == "todo": return "glyph-\(label)"
        default: return nil
        }
    }
}

/// The page's tree, keeping the node of each row it describes by the row's key.
struct ScreenTree {
    var rows: [String: ScreenNode] = [:]

    init() {}

    init(_ root: ScreenNode) { add(root) }

    private mutating func add(_ node: ScreenNode) {
        if node.component != nil, let key = node.key { rows[key] = node }
        node.children.forEach { add($0) }
    }
}
