import Foundation

public typealias WindowID = Int
public typealias PaneID = Int
public typealias WorkspaceID = Int

public enum Axis: String, Codable {
    case horizontal
    case vertical
}

public enum Direction: String, Codable {
    case left
    case right
    case up
    case down

    public var axis: Axis { self == .left || self == .right ? .horizontal : .vertical }
    public var isForward: Bool { self == .right || self == .down }

    public var opposite: Direction {
        switch self {
        case .left: return .right
        case .right: return .left
        case .up: return .down
        case .down: return .up
        }
    }
}

public struct Rect: Equatable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public var maxX: Double { x + width }
    public var maxY: Double { y + height }

    public func contains(x px: Double, y py: Double) -> Bool {
        px >= x && px < maxX && py >= y && py < maxY
    }

    func rounded() -> Rect {
        let left = x.rounded(), right = maxX.rounded(), top = y.rounded(), bottom = maxY.rounded()
        return Rect(x: left, y: top, width: right - left, height: bottom - top)
    }
}

public struct SplitDivider: Equatable {
    public var path: [Int]
    public var index: Int
    public var axis: Axis
    public var position: Double
    public var span: Rect
}

public struct WindowInfo: Codable, Equatable {
    public var id: WindowID
    public var app: String
    public var title: String
    public var bundleId: String
    public var autoFloat: Bool
    public var visible: Bool

    public init(id: WindowID, app: String, title: String = "", bundleId: String = "", autoFloat: Bool = false, visible: Bool = true) {
        self.id = id
        self.app = app
        self.title = title
        self.bundleId = bundleId
        self.autoFloat = autoFloat
        self.visible = visible
    }
}

public struct Pane: Codable, Equatable {
    public var id: PaneID
    public var windows: [WindowID]

    public init(id: PaneID, windows: [WindowID] = []) {
        self.id = id
        self.windows = windows
    }
}

public struct Workspace: Codable, Equatable {
    public var id: WorkspaceID
    public var name: String
    public var root: Node
    public var focusedPane: PaneID
    public var zoomedPane: PaneID?
}

public struct Split: Codable, Equatable {
    public var axis: Axis
    public var children: [Node]
    public var fractions: [Double]

    public init(axis: Axis, children: [Node], fractions: [Double]) {
        self.axis = axis
        self.children = children
        self.fractions = fractions
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        axis = try container.decode(Axis.self, forKey: .axis)
        children = try container.decode([Node].self, forKey: .children)
        fractions = try container.decode([Double].self, forKey: .fractions)
        guard !children.isEmpty, children.count == fractions.count, fractions.allSatisfy({ $0 > 0 }) else {
            throw DecodingError.dataCorruptedError(forKey: .children, in: container, debugDescription: "Split children and fractions do not match")
        }
    }

    func childRects(in rect: Rect) -> [Rect] {
        var edges = [0.0]
        for fraction in fractions { edges.append(edges[edges.count - 1] + fraction) }
        let origin = axis == .horizontal ? rect.x : rect.y
        let extent = axis == .horizontal ? rect.width : rect.height
        return children.indices.map { index in
            let start = origin + extent * edges[index]
            let end = index == children.count - 1 ? origin + extent : origin + extent * edges[index + 1]
            return axis == .horizontal
                ? Rect(x: start, y: rect.y, width: end - start, height: rect.height)
                : Rect(x: rect.x, y: start, width: rect.width, height: end - start)
        }
    }
}

public indirect enum Node: Codable, Equatable {
    case pane(Pane)
    case split(Split)

    public var panes: [Pane] {
        switch self {
        case .pane(let pane): return [pane]
        case .split(let split): return split.children.flatMap(\.panes)
        }
    }

    public func node(at path: [Int]) -> Node? {
        guard let head = path.first else { return self }
        guard case .split(let split) = self, split.children.indices.contains(head) else { return nil }
        return split.children[head].node(at: Array(path.dropFirst()))
    }

    public func path(of pane: PaneID) -> [Int]? {
        switch self {
        case .pane(let leaf):
            return leaf.id == pane ? [] : nil
        case .split(let split):
            for (index, child) in split.children.enumerated() {
                if let rest = child.path(of: pane) { return [index] + rest }
            }
            return nil
        }
    }

    func dividers(path: [Int], in rect: Rect) -> [SplitDivider] {
        guard case .split(let split) = self else { return [] }
        let rects = split.childRects(in: rect)
        let own = split.children.indices.dropFirst().map { index in
            SplitDivider(path: path, index: index, axis: split.axis, position: split.axis == .horizontal ? rects[index].x : rects[index].y, span: rect)
        }
        return own + zip(split.children.indices, split.children).flatMap { index, child in child.dividers(path: path + [index], in: rects[index]) }
    }

    public func paneRects(in rect: Rect) -> [(pane: Pane, rect: Rect)] {
        switch self {
        case .pane(let pane):
            return [(pane, rect)]
        case .split(let split):
            return zip(split.children, split.childRects(in: rect)).flatMap { child, childRect in child.paneRects(in: childRect) }
        }
    }

    func rect(at path: ArraySlice<Int>, in rect: Rect) -> Rect? {
        guard let head = path.first else { return rect }
        guard case .split(let split) = self, split.children.indices.contains(head) else { return nil }
        return split.children[head].rect(at: path.dropFirst(), in: split.childRects(in: rect)[head])
    }

    @discardableResult
    mutating func update(at path: ArraySlice<Int>, _ body: (inout Node) -> Void) -> Bool {
        guard let head = path.first else {
            body(&self)
            return true
        }
        guard case .split(var split) = self, split.children.indices.contains(head) else { return false }
        let found = split.children[head].update(at: path.dropFirst(), body)
        self = .split(split)
        return found
    }

    @discardableResult
    mutating func update(pane id: PaneID, _ body: (inout Pane) -> Void) -> Bool {
        switch self {
        case .pane(var pane):
            guard pane.id == id else { return false }
            body(&pane)
            self = .pane(pane)
            return true
        case .split(var split):
            for index in split.children.indices where split.children[index].update(pane: id, body) {
                self = .split(split)
                return true
            }
            return false
        }
    }

    mutating func forEachPane(_ body: (inout Pane) -> Void) {
        switch self {
        case .pane(var pane):
            body(&pane)
            self = .pane(pane)
        case .split(var split):
            for index in split.children.indices { split.children[index].forEachPane(body) }
            self = .split(split)
        }
    }

    func normalized() -> Node {
        guard case .split(let split) = self else { return self }
        let total = split.fractions.reduce(0, +)
        var children: [Node] = []
        var fractions: [Double] = []
        for (child, fraction) in zip(split.children, split.fractions) {
            let share = fraction / total
            switch child.normalized() {
            case .split(let inner) where inner.axis == split.axis:
                children += inner.children
                fractions += inner.fractions.map { $0 * share }
            case let other:
                children.append(other)
                fractions.append(share)
            }
        }
        return children.count == 1 ? children[0] : .split(Split(axis: split.axis, children: children, fractions: fractions))
    }
}

public struct PaneSpec: Decodable, Equatable {
    public var apps: [String]
    public var windows: [WindowID]
    public var rest: Bool

    enum CodingKeys: String, CodingKey {
        case apps, windows, rest
    }

    public init(apps: [String] = [], windows: [WindowID] = [], rest: Bool = false) {
        self.apps = apps
        self.windows = windows
        self.rest = rest
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        apps = try container.decodeIfPresent([String].self, forKey: .apps) ?? []
        windows = try container.decodeIfPresent([WindowID].self, forKey: .windows) ?? []
        rest = try container.decodeIfPresent(Bool.self, forKey: .rest) ?? false
    }
}

public struct SpecChild: Decodable, Equatable {
    public var fraction: Double?
    public var node: NodeSpec

    public init(fraction: Double? = nil, node: NodeSpec) {
        self.fraction = fraction
        self.node = node
    }
}

public indirect enum NodeSpec: Decodable, Equatable {
    case pane(PaneSpec)
    case split(Axis, [SpecChild])

    enum CodingKeys: String, CodingKey {
        case split, children, pane
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let pane = try container.decodeIfPresent(PaneSpec.self, forKey: .pane) {
            self = .pane(pane)
            return
        }
        guard let axis = try container.decodeIfPresent(Axis.self, forKey: .split),
            let children = try container.decodeIfPresent([SpecChild].self, forKey: .children), !children.isEmpty
        else {
            throw DecodingError.dataCorruptedError(forKey: .split, in: container, debugDescription: "A node needs either pane, or split with children")
        }
        self = .split(axis, children)
    }
}

public enum ModelError: Error, Equatable {
    case invalid(String)
    case unknownWindow(WindowID)
    case unknownPane(PaneID)
    case unknownSplit([Int])
    case unknownWorkspace(WorkspaceID)

    public var message: String {
        switch self {
        case .invalid(let reason): return reason
        case .unknownWindow(let id): return "Unknown window \(id)"
        case .unknownPane(let id): return "Unknown pane \(id)"
        case .unknownSplit(let path): return "No split at path \(path)"
        case .unknownWorkspace(let id): return "Unknown workspace \(id)"
        }
    }
}

public enum DropZone: Equatable {
    case stack
    case edge(Direction)

    public var name: String {
        switch self {
        case .stack: return "stack"
        case .edge(let side): return side.rawValue
        }
    }
}

public struct DropTarget: Equatable {
    public var pane: PaneID
    public var zone: DropZone
    public var frame: Rect
}

public struct Model: Codable, Equatable {
    public static let minFraction = 0.05
    public static let dropSideFraction = 0.25
    public static let dropEndPoints = 40.0
    public static let dropEndFraction = 0.1

    public private(set) var workspaces: [Workspace]
    public private(set) var current: WorkspaceID = 0
    public private(set) var focusedWindow: WindowID?
    public private(set) var windows: [WindowID: WindowInfo] = [:]
    public private(set) var floating: [WindowID] = []
    private var overrides: [WindowID: Bool] = [:]
    private var homes: [WindowID: PaneID] = [:]
    private var nextPaneId: PaneID
    private var nextWorkspaceId: WorkspaceID = 1
    private var parked: Set<WindowID> = []

    enum CodingKeys: String, CodingKey {
        case workspaces, current, nextWorkspaceId, focusedWindow, windows, floating, overrides, homes, nextPaneId, parked
    }

    private enum LegacyKeys: String, CodingKey {
        case root, focusedPane
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let saved = try container.decodeIfPresent([Workspace].self, forKey: .workspaces), !saved.isEmpty {
            workspaces = saved
            let savedCurrent = try container.decode(WorkspaceID.self, forKey: .current)
            current = savedCurrent
            nextWorkspaceId = try container.decode(WorkspaceID.self, forKey: .nextWorkspaceId)
            guard saved.contains(where: { $0.id == savedCurrent }) else {
                throw DecodingError.dataCorruptedError(forKey: .current, in: container, debugDescription: "Current workspace does not exist")
            }
        } else {
            let legacy = try decoder.container(keyedBy: LegacyKeys.self)
            let root = try legacy.decode(Node.self, forKey: .root)
            workspaces = [Workspace(id: 0, name: "Main", root: root, focusedPane: try legacy.decode(PaneID.self, forKey: .focusedPane))]
        }
        focusedWindow = try container.decodeIfPresent(WindowID.self, forKey: .focusedWindow)
        windows = try container.decode([WindowID: WindowInfo].self, forKey: .windows)
        floating = try container.decode([WindowID].self, forKey: .floating)
        overrides = try container.decode([WindowID: Bool].self, forKey: .overrides)
        homes = try container.decode([WindowID: PaneID].self, forKey: .homes)
        nextPaneId = try container.decode(PaneID.self, forKey: .nextPaneId)
        parked = try container.decodeIfPresent(Set<WindowID>.self, forKey: .parked) ?? []
    }

    public init(fractions: [Double] = [1]) {
        let total = fractions.reduce(0, +)
        let leaves = fractions.indices.map { Node.pane(Pane(id: $0)) }
        let root = leaves.count == 1
            ? leaves[0]
            : Node.split(Split(axis: .horizontal, children: leaves, fractions: fractions.map { $0 / total }))
        workspaces = [Workspace(id: 0, name: "Main", root: root, focusedPane: 0)]
        nextPaneId = fractions.count
    }

    private var currentIndex: Int { workspaces.firstIndex { $0.id == current } ?? 0 }

    public private(set) var root: Node {
        get { workspaces[currentIndex].root }
        set { workspaces[currentIndex].root = newValue }
    }

    public private(set) var focusedPane: PaneID {
        get { workspaces[currentIndex].focusedPane }
        set {
            workspaces[currentIndex].focusedPane = newValue
        }
    }

    public private(set) var zoomedPane: PaneID? {
        get { workspaces[currentIndex].zoomedPane == nil ? nil : focusedPane }
        set { workspaces[currentIndex].zoomedPane = newValue }
    }

    public var panes: [Pane] { root.panes }

    private var assignedAnywhere: Set<WindowID> {
        Set(workspaces.flatMap { $0.root.panes.flatMap(\.windows) })
    }

    public var unassigned: [WindowID] {
        let assigned = assignedAnywhere
        return windows.values.filter { !assigned.contains($0.id) && !isFloating($0) }.map(\.id).sorted()
    }

    public var elsewhere: [WindowID] {
        let here = Set(panes.flatMap(\.windows))
        return assignedAnywhere.subtracting(here).sorted()
    }

    public func containingWorkspaces(of window: WindowID) -> [Workspace] {
        workspaces.filter { $0.root.panes.contains { $0.windows.contains(window) } }
    }

    public var parkedWindows: [WindowID] {
        let hidden = zoomedPane == nil ? [] : panes.filter { $0.id != zoomedPane }.flatMap(\.windows)
        return unassigned.filter(parked.contains) + elsewhere + hidden
    }

    public func isParked(_ id: WindowID) -> Bool {
        parked.contains(id) || elsewhere.contains(id)
    }

    public func pane(_ id: PaneID) -> Pane? {
        panes.first { $0.id == id }
    }

    public func paneID(containing window: WindowID) -> PaneID? {
        panes.first { $0.windows.contains(window) }?.id
    }

    public func node(at path: [Int]) -> Node? {
        root.node(at: path)
    }

    public func path(of pane: PaneID) -> [Int]? {
        root.path(of: pane)
    }

    public func rect(at path: [Int], in screen: Rect) -> Rect? {
        root.rect(at: path[...], in: screen)
    }

    private func isFloating(_ info: WindowInfo) -> Bool {
        overrides[info.id] ?? info.autoFloat
    }

    private func existing(_ id: PaneID?) -> PaneID? {
        id.flatMap { path(of: $0) == nil ? nil : $0 }
    }

    private mutating func makePane(windows: [WindowID] = []) -> Pane {
        defer { nextPaneId += 1 }
        return Pane(id: nextPaneId, windows: windows)
    }

    private mutating func removeFromPanes(_ ids: [WindowID]) {
        root.forEachPane { pane in pane.windows.removeAll { ids.contains($0) } }
    }

    private mutating func removeFromAllPanes(_ ids: [WindowID]) {
        for position in workspaces.indices {
            workspaces[position].root.forEachPane { pane in pane.windows.removeAll { ids.contains($0) } }
        }
    }

    private mutating func insert(_ ids: [WindowID], into pane: PaneID) {
        removeFromPanes(ids)
        parked.subtract(ids)
        root.update(pane: pane) { $0.windows.insert(contentsOf: ids, at: 0) }
    }

    private mutating func forget(_ id: WindowID) {
        removeFromAllPanes([id])
        homes[id] = nil
        parked.remove(id)
        overrides[id] = nil
        windows[id] = nil
    }

    private mutating func raise(_ id: WindowID, in pane: PaneID) {
        root.update(pane: pane) { leaf in
            leaf.windows.removeAll { $0 == id }
            leaf.windows.insert(id, at: 0)
        }
    }

    private func managed(_ id: WindowID) throws {
        guard let info = windows[id] else { throw ModelError.unknownWindow(id) }
        guard !isFloating(info) else { throw ModelError.invalid("Window \(id) is floating and has no pane") }
    }

    public mutating func sync(_ infos: [WindowInfo], alive: Set<WindowID> = [], placing: (WindowInfo) -> PaneID? = { _ in nil }) {
        var latest: [WindowID: WindowInfo] = [:]
        for info in infos where latest[info.id] == nil { latest[info.id] = info }

        let known = assignedAnywhere.union(homes.keys).union(overrides.keys).union(windows.keys).union(parked)
        var kept: [WindowID: WindowInfo] = [:]
        for id in known {
            guard let info = latest[id] else {
                if alive.contains(id), let was = windows[id] { kept[id] = was } else { forget(id) }
                continue
            }
            if let was = windows[id], was.app != info.app { forget(id) }
        }
        let keptFloating = floating.filter { kept[$0] != nil }
        windows = latest.merging(kept) { current, _ in current }

        floating = keptFloating
        let assigned = assignedAnywhere
        var additions: [PaneID: [WindowID]] = [:]
        var seen = Set<WindowID>()
        for info in infos where seen.insert(info.id).inserted {
            let id = info.id
            let home = paneID(containing: id)
            if !info.visible || isFloating(info) { parked.remove(id) }
            if isFloating(info) {
                removeFromAllPanes([id])
                homes[id] = nil
                if info.visible { floating.append(id) }
            } else if info.visible {
                guard home == nil, !parked.contains(id) else { continue }
                if let target = existing(homes.removeValue(forKey: id)) {
                    additions[target, default: []].append(id)
                } else if !assigned.contains(id) {
                    additions[existing(placing(info)) ?? focusedPane, default: []].append(id)
                }
            } else if let home {
                homes[id] = home
                removeFromPanes([id])
            } else if homes[id] == nil, let target = existing(placing(info)) {
                homes[id] = target
            }
        }
        for (pane, ids) in additions { root.update(pane: pane) { $0.windows.insert(contentsOf: ids, at: 0) } }

        if let id = focusedWindow, windows[id]?.visible != true { focusedWindow = nil }
        if path(of: focusedPane) == nil { focusedPane = panes[0].id }
    }

    public mutating func focus(_ id: WindowID) {
        guard windows[id] != nil else { return }
        if let pane = paneID(containing: id) {
            focusedWindow = id
            focusedPane = pane
            raise(id, in: pane)
        } else if floating.contains(id) {
            focusedWindow = id
        }
    }

    public mutating func activate(_ frontToBack: [WindowID]) {
        for pane in panes {
            if let id = frontToBack.first(where: pane.windows.contains) { raise(id, in: pane.id) }
        }
        if let focusedWindow { focus(focusedWindow) }
    }

    public mutating func reveal(_ id: WindowID) {
        if paneID(containing: id) == nil {
            if let other = containingWorkspaces(of: id).first {
                current = other.id
            } else if unassigned.contains(id) {
                insert([id], into: existing(homes.removeValue(forKey: id)) ?? focusedPane)
            }
        }
        focus(id)
    }

    public mutating func focusPane(_ direction: Direction) -> WindowID? {
        var current = focusedPane
        for _ in panes {
            guard let next = neighbour(of: current, direction: direction) ?? farthest(from: current, direction: direction.opposite) else { return nil }
            current = next
            if let top = pane(next)?.windows.first {
                focusedPane = next
                focusedWindow = top
                return top
            }
        }
        return nil
    }

    public mutating func select(pane id: PaneID) throws {
        guard let target = pane(id) else { throw ModelError.unknownPane(id) }
        focusedPane = id
        focusedWindow = target.windows.first
    }

    private func farthest(from pane: PaneID, direction: Direction) -> PaneID? {
        var current = pane
        while let next = neighbour(of: current, direction: direction) { current = next }
        return current == pane ? nil : current
    }

    public mutating func cycle(step: Int) -> WindowID? {
        guard let stack = pane(focusedPane)?.windows, stack.count > 1 else { return nil }
        let rotated = step > 0 ? Array(stack.dropFirst()) + [stack[0]] : [stack[stack.count - 1]] + stack.dropLast()
        root.update(pane: focusedPane) { $0.windows = rotated }
        focusedWindow = rotated[0]
        return rotated[0]
    }

    @discardableResult
    public mutating func split(pane id: PaneID, axis: Axis, before: Bool = false) throws -> PaneID {
        guard let path = path(of: id) else { throw ModelError.unknownPane(id) }
        let created = makePane()
        zoomedPane = nil
        root.update(at: path[...]) { node in
            node = .split(Split(axis: axis, children: before ? [.pane(created), node] : [node, .pane(created)], fractions: [0.5, 0.5]))
        }
        root = root.normalized()
        return created.id
    }

    public mutating func remove(pane id: PaneID) throws {
        guard let path = path(of: id) else { throw ModelError.unknownPane(id) }
        let parentPath = Array(path.dropLast())
        guard let index = path.last, case .split(var split)? = root.node(at: parentPath), let removed = pane(id) else { return }
        let sibling = index > 0 ? index - 1 : index + 1
        let target = split.children[sibling].panes[0].id
        split.fractions[sibling] += split.fractions[index]
        split.children.remove(at: index)
        split.fractions.remove(at: index)
        root.update(at: parentPath[...]) { $0 = .split(split) }
        let moved = removed.windows
        root.update(pane: target) { $0.windows = moved + $0.windows }
        root = root.normalized()
        for (window, home) in homes where home == id { homes[window] = target }
        if focusedPane == id { focusedPane = target }
    }

    public mutating func assign(windows ids: [WindowID], to pane: PaneID) throws {
        guard self.pane(pane) != nil else { throw ModelError.unknownPane(pane) }
        var unique: [WindowID] = []
        for id in ids where !unique.contains(id) {
            try managed(id)
            unique.append(id)
        }
        insert(unique, into: pane)
        for id in unique { homes[id] = nil }
        if let focusedWindow, unique.contains(focusedWindow) { focusedPane = pane }
    }

    public mutating func unassign(windows ids: [WindowID]) throws {
        for id in ids { try managed(id) }
        park(ids)
    }

    public mutating func unassignAll() {
        park(panes.flatMap(\.windows))
    }

    public mutating func unassignFocused() -> WindowID? {
        guard let id = focusedWindow, paneID(containing: id) != nil else { return nil }
        park([id])
        return pane(focusedPane)?.windows.first
    }

    private mutating func park(_ ids: [WindowID]) {
        removeFromPanes(ids)
        releaseOrphans(ids)
    }

    private mutating func releaseOrphans(_ ids: [WindowID]) {
        let assigned = assignedAnywhere
        for id in ids { homes[id] = nil }
        parked.formUnion(ids.filter { !assigned.contains($0) })
        if let focusedWindow, ids.contains(focusedWindow), paneID(containing: focusedWindow) == nil { self.focusedWindow = nil }
    }

    public mutating func setFractions(at path: [Int], _ fractions: [Double]) throws {
        guard case .split(var split)? = root.node(at: path) else { throw ModelError.unknownSplit(path) }
        guard fractions.count == split.children.count, fractions.allSatisfy({ $0 > 0 && $0.isFinite }) else {
            throw ModelError.invalid("Expected \(split.children.count) positive fractions")
        }
        let total = fractions.reduce(0, +)
        split.fractions = fractions.map { $0 / total }
        root.update(at: path[...]) { $0 = .split(split) }
    }

    public mutating func splitFocusedPane(_ axis: Axis) {
        let source = focusedPane
        guard let created = try? split(pane: source, axis: axis) else { return }
        if let id = focusedWindow, paneID(containing: id) == source { try? assign(windows: [id], to: created) }
        focusedPane = created
    }

    public mutating func toggleZoom() {
        zoomedPane = zoomedPane == nil ? focusedPane : nil
    }

    public mutating func mergePane() {
        try? remove(pane: focusedPane)
    }

    public mutating func moveFocusedWindow(_ direction: Direction) {
        guard let id = focusedWindow, let from = paneID(containing: id) else { return }
        if let to = neighbour(of: from, direction: direction) {
            try? assign(windows: [id], to: to)
        } else {
            removeFromPanes([id])
            focusedPane = addPane(at: direction, windows: [id])
        }
    }

    private mutating func addPane(at direction: Direction, windows: [WindowID]) -> PaneID {
        let created = makePane(windows: windows)
        zoomedPane = nil
        var split: Split
        if case .split(let existing) = root, existing.axis == direction.axis {
            split = existing
        } else {
            split = Split(axis: direction.axis, children: [root], fractions: [1])
        }
        let edge = direction.isForward ? split.children.count - 1 : 0
        let half = split.fractions[edge] / 2
        split.fractions[edge] = half
        split.children.insert(.pane(created), at: direction.isForward ? split.children.count : 0)
        split.fractions.insert(half, at: direction.isForward ? split.fractions.count : 0)
        root = Node.split(split).normalized()
        return created.id
    }

    public mutating func resizeFocusedPane(by points: Double, in screen: Rect) {
        guard let path = path(of: focusedPane), let index = path.last else { return }
        let parentPath = Array(path.dropLast())
        guard case .split(let split)? = root.node(at: parentPath), let rect = rect(at: parentPath, in: screen) else { return }
        let delta = points / (split.axis == .horizontal ? rect.width : rect.height)
        let neighbour = index < split.children.count - 1 ? index + 1 : index - 1
        let room = delta > 0
            ? max(0, min(delta, split.fractions[neighbour] - Self.minFraction))
            : min(0, max(delta, Self.minFraction - split.fractions[index]))
        var fractions = split.fractions
        fractions[index] += room
        fractions[neighbour] -= room
        try? setFractions(at: parentPath, fractions)
    }

    public mutating func moveEdge(of pane: PaneID, _ direction: Direction, to coordinate: Double, in screen: Rect) {
        guard var parentPath = path(of: pane) else { return }
        while let index = parentPath.popLast() {
            guard case .split(let split)? = root.node(at: parentPath), split.axis == direction.axis,
                direction.isForward ? index < split.children.count - 1 : index > 0
            else { continue }
            moveDivider(at: parentPath, index: direction.isForward ? index + 1 : index, to: coordinate, in: screen)
            return
        }
    }

    public mutating func moveDivider(at path: [Int], index: Int, to coordinate: Double, in screen: Rect) {
        guard case .split(let split)? = root.node(at: path), split.children.indices.dropFirst().contains(index),
            let rect = rect(at: path, in: screen)
        else { return }
        var edges = [0.0]
        for fraction in split.fractions { edges.append(edges[edges.count - 1] + fraction) }
        let origin = split.axis == .horizontal ? rect.x : rect.y
        let extent = split.axis == .horizontal ? rect.width : rect.height
        let position = (coordinate - origin) / extent
        edges[index] = min(max(position, edges[index - 1] + Self.minFraction), edges[index + 1] - Self.minFraction)
        try? setFractions(at: path, (0..<split.children.count).map { edges[$0 + 1] - edges[$0] })
    }

    public func dropTarget(for window: WindowID, x: Double, y: Double, in screen: Rect) -> DropTarget? {
        guard zoomedPane == nil, let (pane, rect) = root.paneRects(in: screen).first(where: { $0.rect.contains(x: x, y: y) }) else { return nil }
        let own = pane.id == paneID(containing: window)
        let side = rect.width * Self.dropSideFraction
        let end = min(Self.dropEndPoints, rect.height * Self.dropEndFraction)
        let distances: [(side: Direction, distance: Double)] = [
            (.left, (x - rect.x) / side), (.right, (rect.maxX - x) / side),
            (.up, (y - rect.y) / end), (.down, (rect.maxY - y) / end),
        ]
        guard let nearest = distances.min(by: { $0.distance < $1.distance }), nearest.distance < 1 else {
            return own ? nil : DropTarget(pane: pane.id, zone: .stack, frame: rect.rounded())
        }
        guard !own || pane.windows != [window] else { return nil }
        var half = rect
        switch nearest.side {
        case .left: half.width /= 2
        case .right: half.width /= 2; half.x += half.width
        case .up: half.height /= 2
        case .down: half.height /= 2; half.y += half.height
        }
        return DropTarget(pane: pane.id, zone: .edge(nearest.side), frame: half.rounded())
    }

    public mutating func drop(_ window: WindowID, on target: DropTarget) throws {
        switch target.zone {
        case .stack:
            try assign(windows: [window], to: target.pane)
        case .edge(let side):
            try managed(window)
            let created = try split(pane: target.pane, axis: side.axis, before: !side.isForward)
            try assign(windows: [window], to: created)
        }
        focus(window)
    }

    public func dividers(in screen: Rect) -> [SplitDivider] {
        root.dividers(path: [], in: screen)
    }

    public mutating func toggleFloat() {
        guard let id = focusedWindow, let info = windows[id] else { return }
        let nowFloating = !isFloating(info)
        overrides[id] = nowFloating
        if nowFloating {
            removeFromAllPanes([id])
            homes[id] = nil
            floating.append(id)
        } else {
            floating.removeAll { $0 == id }
            insert([id], into: focusedPane)
        }
    }

    public mutating func arrange(root spec: NodeSpec, workspace id: WorkspaceID? = nil) throws {
        let target = id ?? current
        guard let position = workspaces.firstIndex(where: { $0.id == target }) else { throw ModelError.unknownWorkspace(target) }
        var leaves: [(id: PaneID, spec: PaneSpec)] = []
        let built = try build(spec, leaves: &leaves)

        let previous = workspaces[position].root.panes.flatMap(\.windows)
        let wasAssigned = Set(previous)
        let candidates = previous + windows.values.filter { !isFloating($0) && !wasAssigned.contains($0.id) }.map(\.id).sorted()
        var buckets: [PaneID: [WindowID]] = [:]
        var placed = Set<WindowID>()
        for leaf in leaves {
            for id in leaf.spec.windows {
                try managed(id)
                if placed.insert(id).inserted { buckets[leaf.id, default: []].append(id) }
            }
        }
        let restPane = leaves.first { $0.spec.rest }?.id
        for id in candidates where !placed.contains(id) {
            let app = windows[id]?.app ?? ""
            let byApp = leaves.first { leaf in leaf.spec.apps.contains { $0.caseInsensitiveCompare(app) == .orderedSame } }?.id
            if let leaf = byApp ?? (wasAssigned.contains(id) ? restPane : nil) { buckets[leaf, default: []].append(id) }
        }

        workspaces[position].zoomedPane = nil
        workspaces[position].root = built.normalized()
        workspaces[position].root.forEachPane { $0.windows = buckets[$0.id] ?? [] }
        for id in placed.union(candidates) { homes[id] = nil }
        parked.subtract(buckets.values.joined())
        releaseOrphans(previous.filter { !buckets.values.joined().contains($0) })
        let focusedHome = target == current ? focusedWindow.flatMap { paneID(containing: $0) } : nil
        workspaces[position].focusedPane = focusedHome ?? workspaces[position].root.panes[0].id
        if target == current, let focusedWindow, focusedHome == nil, !floating.contains(focusedWindow) { self.focusedWindow = nil }
    }

    @discardableResult
    public mutating func createWorkspace(name: String? = nil, root spec: NodeSpec? = nil) throws -> WorkspaceID {
        let label = name?.trimmingCharacters(in: .whitespaces)
        guard label?.isEmpty != true else { throw ModelError.invalid("Workspace name must not be empty") }
        var draft = self
        let id = draft.nextWorkspaceId
        draft.nextWorkspaceId += 1
        let pane = draft.makePane()
        draft.workspaces.append(Workspace(id: id, name: label ?? draft.nextWorkspaceName, root: .pane(pane), focusedPane: pane.id))
        if let spec { try draft.arrange(root: spec, workspace: id) }
        self = draft
        return id
    }

    private var nextWorkspaceName: String {
        let names = Set(workspaces.map(\.name))
        var number = workspaces.count + 1
        while names.contains("Workspace \(number)") { number += 1 }
        return "Workspace \(number)"
    }

    @discardableResult
    public mutating func switchWorkspace(_ id: WorkspaceID) throws -> WindowID? {
        guard workspaces.contains(where: { $0.id == id }) else { throw ModelError.unknownWorkspace(id) }
        guard id != current else { return nil }
        current = id
        focusedWindow = pane(focusedPane)?.windows.first
        return focusedWindow
    }

    public mutating func cycleWorkspace(step: Int) -> WindowID? {
        let count = workspaces.count
        return try? switchWorkspace(workspaces[((currentIndex + step) % count + count) % count].id)
    }

    public mutating func renameWorkspace(_ id: WorkspaceID, name: String) throws {
        guard let position = workspaces.firstIndex(where: { $0.id == id }) else { throw ModelError.unknownWorkspace(id) }
        let label = name.trimmingCharacters(in: .whitespaces)
        guard !label.isEmpty else { throw ModelError.invalid("Workspace name must not be empty") }
        workspaces[position].name = label
    }

    public mutating func moveWorkspace(_ id: WorkspaceID, to destination: Int) throws {
        guard let position = workspaces.firstIndex(where: { $0.id == id }) else { throw ModelError.unknownWorkspace(id) }
        let moved = workspaces.remove(at: position)
        workspaces.insert(moved, at: min(max(destination, 0), workspaces.count))
    }

    @discardableResult
    public mutating func deleteWorkspace(_ id: WorkspaceID) throws -> WindowID? {
        guard let position = workspaces.firstIndex(where: { $0.id == id }) else { throw ModelError.unknownWorkspace(id) }
        guard workspaces.count > 1 else { throw ModelError.invalid("The last workspace cannot be deleted") }
        let removed = workspaces.remove(at: position)
        releaseOrphans(removed.root.panes.flatMap(\.windows))
        guard id == current else { return nil }
        current = workspaces[min(position, workspaces.count - 1)].id
        focusedWindow = pane(focusedPane)?.windows.first
        return focusedWindow
    }

    private mutating func build(_ spec: NodeSpec, leaves: inout [(id: PaneID, spec: PaneSpec)]) throws -> Node {
        switch spec {
        case .pane(let paneSpec):
            let created = makePane()
            leaves.append((created.id, paneSpec))
            return .pane(created)
        case .split(let axis, let children):
            let given = children.compactMap(\.fraction)
            guard given.allSatisfy({ $0 > 0 && $0 < 1 }) else {
                throw ModelError.invalid("fraction must be greater than 0 and less than 1")
            }
            let remaining = 1 - given.reduce(0, +)
            let missing = children.count - given.count
            let each = remaining > 0 ? remaining / Double(max(missing, 1)) : 1 / Double(children.count)
            var nodes: [Node] = []
            for child in children { nodes.append(try build(child.node, leaves: &leaves)) }
            return .split(Split(axis: axis, children: nodes, fractions: children.map { $0.fraction ?? each }))
        }
    }

    public var shownPanes: [Pane] {
        panes.filter { zoomedPane == nil || $0.id == zoomedPane }
    }

    public func paneFrames(in screen: Rect) -> [PaneID: Rect] {
        Dictionary(uniqueKeysWithValues: root.paneRects(in: screen).map { ($0.pane.id, $0.rect) })
    }

    public func windowFrames(in screen: Rect) -> [WindowID: Rect] {
        var result: [WindowID: Rect] = [:]
        let zoomed = zoomedPane
        for (pane, rect) in root.paneRects(in: screen) where zoomed == nil || pane.id == zoomed {
            for id in pane.windows { result[id] = (zoomed == nil ? rect : screen).rounded() }
        }
        return result
    }

    public func neighbour(of pane: PaneID, direction: Direction) -> PaneID? {
        let frames = paneFrames(in: Rect(x: 0, y: 0, width: 1, height: 1))
        guard let from = frames[pane] else { return nil }
        let eps = 1e-6
        var best: (id: PaneID, overlap: Double)?
        for candidate in panes where candidate.id != pane {
            guard let to = frames[candidate.id] else { continue }
            let touching: Bool
            switch direction {
            case .right: touching = abs(to.x - from.maxX) < eps
            case .left: touching = abs(to.maxX - from.x) < eps
            case .down: touching = abs(to.y - from.maxY) < eps
            case .up: touching = abs(to.maxY - from.y) < eps
            }
            let overlap = direction.axis == .horizontal
                ? min(to.maxY, from.maxY) - max(to.y, from.y)
                : min(to.maxX, from.maxX) - max(to.x, from.x)
            if touching, overlap > eps, overlap > (best?.overlap ?? 0) + eps { best = (candidate.id, overlap) }
        }
        return best?.id
    }
}
