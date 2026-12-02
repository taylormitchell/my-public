import Foundation

public struct WindowView: Encodable, Equatable {
    public var id: WindowID
    public var app: String
    public var title: String
}

public struct WorkspaceView: Encodable, Equatable {
    public var id: WorkspaceID
    public var name: String
    public var current: Bool
    public var panes: Int
    public var windows: [WindowView]
}

public struct ElsewhereView: Encodable, Equatable {
    public var id: WindowID
    public var app: String
    public var title: String
    public var workspaces: [String]
}

public struct FrameView: Encodable, Equatable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    init(_ rect: Rect) {
        x = rect.x
        y = rect.y
        width = rect.width
        height = rect.height
    }
}

public struct PaneView: Encodable, Equatable {
    public var id: PaneID
    public var frame: FrameView
    public var windows: [WindowView]
}

public struct ChildView: Encodable, Equatable {
    public var fraction: Double
    public var node: NodeView
}

public indirect enum NodeView: Encodable, Equatable {
    case pane(id: PaneID, windows: [WindowView])
    case split(axis: Axis, children: [ChildView])

    enum CodingKeys: String, CodingKey {
        case type, id, windows, axis, children
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .pane(let id, let windows):
            try container.encode("pane", forKey: .type)
            try container.encode(id, forKey: .id)
            try container.encode(windows, forKey: .windows)
        case .split(let axis, let children):
            try container.encode("split", forKey: .type)
            try container.encode(axis, forKey: .axis)
            try container.encode(children, forKey: .children)
        }
    }
}

public struct StateView: Encodable, Equatable {
    public var focusedPane: PaneID
    public var zoomedPane: PaneID?
    public var focusedWindow: WindowID?
    public var root: NodeView
    public var panes: [PaneView]
    public var unassigned: [WindowView]
    public var floating: [WindowView]
    public var currentWorkspace: WorkspaceID
    public var workspaces: [WorkspaceView]
    public var elsewhere: [ElsewhereView]
    public var newPane: PaneID?
    public var newWorkspace: WorkspaceID?

    enum CodingKeys: String, CodingKey {
        case focusedPane, zoomedPane, focusedWindow, root, panes, unassigned, floating, currentWorkspace, workspaces, elsewhere, newPane, newWorkspace
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(focusedPane, forKey: .focusedPane)
        try container.encode(zoomedPane, forKey: .zoomedPane)
        try container.encode(focusedWindow, forKey: .focusedWindow)
        try container.encode(root, forKey: .root)
        try container.encode(panes, forKey: .panes)
        try container.encode(unassigned, forKey: .unassigned)
        try container.encode(floating, forKey: .floating)
        try container.encode(currentWorkspace, forKey: .currentWorkspace)
        try container.encode(workspaces, forKey: .workspaces)
        try container.encode(elsewhere, forKey: .elsewhere)
        try container.encodeIfPresent(newPane, forKey: .newPane)
        try container.encodeIfPresent(newWorkspace, forKey: .newWorkspace)
    }
}

extension Model {
    public func view(of id: WindowID) -> WindowView? {
        windows[id].map { WindowView(id: id, app: $0.app, title: $0.title) }
    }

    public func state(newPane: PaneID? = nil, newWorkspace: WorkspaceID? = nil) -> StateView {
        let frames = paneFrames(in: Rect(x: 0, y: 0, width: 1, height: 1))
        return StateView(
            focusedPane: focusedPane,
            zoomedPane: zoomedPane,
            focusedWindow: focusedWindow,
            root: nodeView(root),
            panes: panes.map { pane in
                PaneView(id: pane.id, frame: FrameView(frames[pane.id] ?? Rect(x: 0, y: 0, width: 1, height: 1)), windows: pane.windows.compactMap(view(of:)))
            },
            unassigned: unassigned.compactMap(view(of:)),
            floating: floating.compactMap(view(of:)),
            currentWorkspace: current,
            workspaces: workspaces.map { workspace in
                WorkspaceView(
                    id: workspace.id,
                    name: workspace.name,
                    current: workspace.id == current,
                    panes: workspace.root.panes.count,
                    windows: workspace.root.panes.flatMap(\.windows).compactMap(view(of:))
                )
            },
            elsewhere: elsewhere.compactMap { id in
                windows[id].map { ElsewhereView(id: id, app: $0.app, title: $0.title, workspaces: containingWorkspaces(of: id).map(\.name)) }
            },
            newPane: newPane,
            newWorkspace: newWorkspace
        )
    }

    private func nodeView(_ node: Node) -> NodeView {
        switch node {
        case .pane(let pane):
            return .pane(id: pane.id, windows: pane.windows.compactMap(view(of:)))
        case .split(let split):
            return .split(
                axis: split.axis,
                children: zip(split.children, split.fractions).map { ChildView(fraction: $1, node: nodeView($0)) }
            )
        }
    }
}
