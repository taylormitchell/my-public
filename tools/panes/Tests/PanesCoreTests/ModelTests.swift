import Foundation
import Testing
@testable import PanesCore

private func window(_ id: Int, _ app: String, visible: Bool = true) -> WindowInfo {
    WindowInfo(id: id, app: app, title: "t\(id)", visible: visible)
}

private let screen = Rect(x: 0, y: 0, width: 1000, height: 800)

private func twoPanes() -> Model {
    var model = Model(fractions: [0.25, 0.75])
    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes")]) { $0.app == "OpenCode" ? 0 : 1 }
    return model
}

@Test func startupPlacesLeftAppsInFirstPane() {
    let model = twoPanes()
    #expect(model.panes.map(\.windows) == [[1], [2, 3]])
    #expect(model.root.node(at: [])?.panes.count == 2)
}

@Test func newWindowGoesToTopOfFocusedPane() {
    var model = twoPanes()
    model.focus(2)
    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes"), window(4, "Mail")])
    #expect(model.pane(1)?.windows == [4, 2, 3])
}

@Test func splitInlinesSameAxisAndRemoveCollapses() throws {
    var model = twoPanes()
    let side = try model.split(pane: 1, axis: .horizontal)
    guard case .split(let flat) = model.root else { Issue.record("root should be a split"); return }
    #expect(flat.children.count == 3)
    #expect(flat.fractions == [0.25, 0.375, 0.375])

    let below = try model.split(pane: side, axis: .vertical)
    guard case .split(let nested)? = model.node(at: [2]) else { Issue.record("pane 3 should be a split"); return }
    #expect(nested.axis == .vertical)
    #expect(nested.fractions == [0.5, 0.5])
    #expect(model.panes.map(\.id) == [0, 1, side, below])

    try model.remove(pane: below)
    try model.remove(pane: side)
    #expect(model.panes.map(\.id) == [0, 1])
    guard case .split(let back) = model.root else { Issue.record("root should be a split"); return }
    #expect(back.fractions == [0.25, 0.75])
}

@Test func removingAPaneMovesWindowsToThePreviousSibling() throws {
    var model = twoPanes()
    model.focus(2)
    try model.remove(pane: 1)
    #expect(model.panes.map(\.id) == [0])
    #expect(model.panes[0].windows == [2, 3, 1])
    #expect(model.focusedPane == 0)
    try model.remove(pane: 0)
    #expect(model.panes.count == 1)
}

@Test func unassignedWindowsReturnToTheirPane() throws {
    var model = twoPanes()
    let all = [window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes")]
    model.sync([window(1, "OpenCode"), window(2, "Chrome", visible: false), window(3, "Notes")])
    #expect(model.unassigned == [2])
    #expect(model.pane(1)?.windows == [3])
    model.focus(1)
    model.sync(all)
    #expect(model.pane(1)?.windows == [2, 3])

    try model.assign(windows: [3, 2], to: 1)
    #expect(model.pane(1)?.windows == [3, 2])
    model.unassignAll()
    #expect(model.unassigned == [1, 2, 3])
}

@Test func windowsMissingFromAScanKeepTheirWorkspacesWhileAliveAndLeaveWhenGone() throws {
    var model = twoPanes()
    let other = try model.createWorkspace(name: "Other")
    try model.switchWorkspace(other)
    try model.assign(windows: [2], to: model.panes[0].id)
    try model.switchWorkspace(0)
    #expect(model.containingWorkspaces(of: 2).map(\.id).sorted() == [0, other])

    model.sync([window(3, "Notes")], alive: [1, 2])
    #expect(model.containingWorkspaces(of: 1).map(\.id) == [0])
    #expect(model.containingWorkspaces(of: 2).map(\.id).sorted() == [0, other])
    #expect(model.pane(0)?.windows == [1])

    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes")])
    #expect(model.containingWorkspaces(of: 2).map(\.id).sorted() == [0, other])

    model.sync([window(1, "OpenCode"), window(3, "Notes")])
    #expect(model.containingWorkspaces(of: 2).isEmpty)
    #expect(model.windows[2] == nil)
}

@Test func parkedWindowsStayUnassignedWhileVisibleUntilFocusedOrAssigned() throws {
    var model = twoPanes()
    let all = [window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes")]
    try model.unassign(windows: [2])
    #expect(model.parkedWindows == [2])
    model.sync(all)
    model.sync(all)
    #expect(model.unassigned == [2] && model.isParked(2))

    model.focus(1)
    model.reveal(2)
    #expect(model.pane(0)?.windows == [2, 1])
    #expect(model.parkedWindows == [])

    try model.unassign(windows: [2])
    try model.assign(windows: [2], to: 1)
    model.sync(all)
    #expect(model.pane(1)?.windows == [2, 3])

    try model.unassign(windows: [3])
    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes", visible: false)])
    #expect(model.unassigned == [3] && !model.isParked(3))
    model.sync(all)
    #expect(model.paneID(containing: 3) != nil)
}

@Test func parkedWindowsSurviveSavingAndOldStateIsMigratedToOneWorkspace() throws {
    var model = twoPanes()
    try model.unassign(windows: [2])
    let saved = try JSONEncoder().encode(model)
    let loaded = try JSONDecoder().decode(Model.self, from: saved)
    #expect(loaded.parkedWindows == [2])

    var object = try #require(JSONSerialization.jsonObject(with: saved) as? [String: Any])
    let main = try #require((object["workspaces"] as? [[String: Any]])?.first)
    object["workspaces"] = nil
    object["current"] = nil
    object["nextWorkspaceId"] = nil
    object["root"] = main["root"]
    object["focusedPane"] = main["focusedPane"]
    object["parked"] = nil
    let old = try JSONDecoder().decode(Model.self, from: JSONSerialization.data(withJSONObject: object))
    #expect(old.parkedWindows == [])
    #expect(old.workspaces.map(\.name) == ["Main"])
    #expect(old.panes.map(\.windows) == [[1], [3]])
}

@Test func aWindowInTwoWorkspacesIsParkedWhereverItIsNotShown() throws {
    var model = twoPanes()
    try model.unassign(windows: [3])
    let docs = try model.createWorkspace(name: "Docs", root: .split(.horizontal, [
        SpecChild(fraction: 0.25, node: .pane(PaneSpec(windows: [1]))),
        SpecChild(node: .pane(PaneSpec(windows: [3]))),
    ]))
    #expect(model.current == 0)
    #expect(model.elsewhere == [3])
    #expect(model.parkedWindows == [3])
    #expect(model.unassigned == [])

    try model.switchWorkspace(docs)
    #expect(model.parkedWindows == [2])
    #expect(model.elsewhere == [2])
    #expect(model.windowFrames(in: screen)[3] == Rect(x: 250, y: 0, width: 750, height: 800))
    #expect(model.focusedWindow == 1)

    try model.unassign(windows: [1])
    #expect(model.unassigned == [])
    #expect(model.containingWorkspaces(of: 1).map(\.name) == ["Main"])
    try model.switchWorkspace(0)
    #expect(model.panes.map(\.windows) == [[1], [2]])
}

@Test func focusingAWindowFromAnotherWorkspaceSwitchesToIt() throws {
    var model = twoPanes()
    let all = [window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes"), window(4, "Mail")]
    try model.unassign(windows: [3])
    let other = try model.createWorkspace(name: "Other", root: .pane(PaneSpec(windows: [3])))
    model.sync(all)
    #expect(model.paneID(containing: 3) == nil && model.elsewhere == [3])

    model.reveal(3)
    #expect(model.current == other && model.focusedWindow == 3)
    model.sync(all)
    #expect(model.panes.map(\.windows) == [[3]])
    #expect(model.elsewhere == [1, 2, 4])
}

@Test func deletingAWorkspaceUnassignsWindowsNoOtherWorkspaceHolds() throws {
    var model = twoPanes()
    let spare = try model.createWorkspace(name: "Spare", root: .split(.horizontal, [
        SpecChild(node: .pane(PaneSpec(windows: [1]))),
        SpecChild(node: .pane(PaneSpec(windows: [3]))),
    ]))
    try model.deleteWorkspace(spare)
    #expect(model.workspaces.map(\.name) == ["Main"])
    #expect(model.unassigned == [])

    let docs = try model.createWorkspace(name: "Docs", root: .pane(PaneSpec(windows: [2])))
    try model.unassign(windows: [2])
    #expect(model.unassigned == [])
    try model.switchWorkspace(docs)
    try model.deleteWorkspace(docs)
    #expect(model.current == 0 && model.unassigned == [2] && model.parkedWindows == [2])
    #expect(throws: ModelError.self) { try model.deleteWorkspace(0) }
}

@Test func neighboursAreFoundByGeometry() throws {
    var model = twoPanes()
    let below = try model.split(pane: 1, axis: .vertical)
    #expect(model.neighbour(of: 0, direction: .right) == 1)
    #expect(model.neighbour(of: below, direction: .left) == 0)
    #expect(model.neighbour(of: 1, direction: .down) == below)
    #expect(model.neighbour(of: below, direction: .up) == 1)
    #expect(model.neighbour(of: 1, direction: .up) == nil)
    #expect(model.neighbour(of: 0, direction: .left) == nil)
}

@Test func selectingAPaneFocusesItsTopWindow() throws {
    var model = twoPanes()
    let empty = try model.split(pane: 1, axis: .vertical)
    try model.select(pane: empty)
    #expect(model.focusedPane == empty)
    #expect(model.focusedWindow == nil)
    try model.select(pane: 0)
    #expect(model.focusedWindow == model.pane(0)?.windows.first)
    #expect(throws: ModelError.self) { try model.select(pane: 99) }
}

@Test func movingPastTheEdgeCreatesARootPane() {
    var model = twoPanes()
    model.focus(1)
    model.moveFocusedWindow(.left)
    #expect(model.panes.count == 3)
    #expect(model.panes[0].windows == [1])
    guard case .split(let row) = model.root else { Issue.record("root should be a split"); return }
    #expect(row.fractions == [0.125, 0.125, 0.75])

    model.moveFocusedWindow(.up)
    guard case .split(let column) = model.root else { Issue.record("root should be a split"); return }
    #expect(column.axis == .vertical)
    #expect(model.panes.first?.windows == [1])
    #expect(model.panes.count == 4)
}

@Test func nestedFramesCoverTheScreen() throws {
    var model = twoPanes()
    let below = try model.split(pane: 1, axis: .vertical)
    let frames = model.windowFrames(in: screen)
    #expect(frames[1] == Rect(x: 0, y: 0, width: 250, height: 800))
    #expect(frames[2] == Rect(x: 250, y: 0, width: 750, height: 400))
    #expect(model.paneFrames(in: screen)[below] == Rect(x: 250, y: 400, width: 750, height: 400))
}

@Test func declarativeLayoutSortsWindowsIntoPanes() throws {
    var model = twoPanes()
    let spec = try JSONDecoder().decode(
        NodeSpec.self,
        from: Data(#"{"split":"horizontal","children":[{"fraction":0.5,"node":{"pane":{"apps":["chrome"]}}},{"node":{"split":"vertical","children":[{"node":{"pane":{"windows":[1]}}},{"node":{"pane":{"rest":true}}}]}}]}"#.utf8)
    )
    try model.arrange(root: spec)
    #expect(model.panes.map(\.windows) == [[2], [1], [3]])
    #expect(model.windowFrames(in: screen)[3] == Rect(x: 500, y: 400, width: 500, height: 400))

    try model.arrange(root: .pane(PaneSpec(apps: ["Notes"])))
    #expect(model.panes.map(\.windows) == [[3]])
    #expect(model.unassigned == [1, 2])

    try model.arrange(root: .split(.horizontal, [SpecChild(node: .pane(PaneSpec(apps: ["Chrome"]))), SpecChild(node: .pane(PaneSpec(rest: true)))]))
    #expect(model.panes.map(\.windows) == [[2], [3]])
    #expect(model.unassigned == [1])
}

@Test func draggingAnEdgeResizesTheOwningSplit() throws {
    var model = twoPanes()
    let below = try model.split(pane: 1, axis: .vertical)
    model.moveEdge(of: below, .left, to: 400, in: screen)
    guard case .split(let row) = model.root else { Issue.record("root should be a split"); return }
    #expect(row.fractions == [0.4, 0.6])
    model.moveEdge(of: below, .up, to: 200, in: screen)
    guard case .split(let column)? = model.node(at: [1]) else { Issue.record("pane 1 should be in a split"); return }
    #expect(column.fractions == [0.25, 0.75])
}

@Test func dividersFollowTheTree() throws {
    var model = twoPanes()
    let below = try model.split(pane: 1, axis: .vertical)
    let found = model.dividers(in: screen)
    #expect(found.map(\.path) == [[], [1]])
    #expect(found.map(\.position) == [250, 400])
    #expect(found[1].span == Rect(x: 250, y: 0, width: 750, height: 800))

    model.moveDivider(at: [1], index: 1, to: 200, in: screen)
    #expect(model.paneFrames(in: screen)[below] == Rect(x: 250, y: 200, width: 750, height: 600))
}

@Test func zoomIsAModeThatFollowsFocusUntilToggledOff() throws {
    var model = twoPanes()
    let split = model.windowFrames(in: screen)
    model.focus(2)
    model.toggleZoom()
    #expect(model.zoomedPane == 1)
    #expect(model.windowFrames(in: screen) == [2: screen, 3: screen])
    #expect(model.parkedWindows == [1])

    model.focus(1)
    #expect(model.zoomedPane == 0 && model.focusedPane == 0)
    #expect(model.windowFrames(in: screen) == [1: screen])
    #expect(model.parkedWindows == [2, 3])
    #expect(model.focusPane(.right) == 2)
    #expect(model.zoomedPane == 1)

    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes"), window(4, "Mail")])
    #expect(model.windowFrames(in: screen)[4] == screen)

    try model.remove(pane: 1)
    #expect(model.zoomedPane == 0)
    #expect(model.windowFrames(in: screen)[1] == screen)

    model.toggleZoom()
    #expect(model.zoomedPane == nil)
    #expect(model.parkedWindows.isEmpty)

    model = twoPanes()
    model.toggleZoom()
    model.toggleZoom()
    #expect(model.windowFrames(in: screen) == split)
    model.toggleZoom()
    model.splitFocusedPane(.horizontal)
    #expect(model.zoomedPane == nil)
}

@Test func globalFocusWrapsAtTheEdgeAndSkipsEmptyPanes() throws {
    var model = twoPanes()
    let empty = try model.split(pane: 1, axis: .horizontal)
    #expect(model.neighbour(of: 1, direction: .right) == empty)
    model.focus(2)
    #expect(model.focusPane(.right) == 1)
    #expect(model.focusedPane == 0)
    #expect(model.focusPane(.left) == 2)
    #expect(model.focusedPane == 1)
}

@Test func cyclingAStackRotatesItLikeTabs() {
    var model = twoPanes()
    model.focus(2)
    #expect(model.cycle(step: 1) == 3)
    #expect(model.pane(1)?.windows == [3, 2])
    #expect(model.cycle(step: -1) == 2)
    #expect(model.pane(1)?.windows == [2, 3])
}

@Test func newWorkspacesAreNamedByTheirPosition() throws {
    var model = twoPanes()
    try model.createWorkspace()
    let third = try model.createWorkspace()
    #expect(model.workspaces.map(\.name) == ["Main", "Workspace 2", "Workspace 3"])
    try model.deleteWorkspace(third)
    try model.createWorkspace()
    #expect(model.workspaces.map(\.name) == ["Main", "Workspace 2", "Workspace 3"])
    try model.moveWorkspace(model.workspaces[2].id, to: 0)
    try model.createWorkspace()
    #expect(model.workspaces.map(\.name) == ["Workspace 3", "Main", "Workspace 2", "Workspace 4"])
}

@Test func commandBarRanksPrefixThenWordStartThenFuzzyKeepingListOrderOnTies() {
    let titles = [["Research", "Workspace 1"], ["Bills", "Workspace 2"], ["Split right"], ["Split down"], ["Rename workspace"]]
    #expect(rankCommands(query: "", titles: titles) == [0, 1, 2, 3, 4])
    #expect(rankCommands(query: "w", titles: titles) == [0, 1, 4, 3])
    #expect(rankCommands(query: "SD", titles: titles) == [3])
    #expect(rankCommands(query: "right", titles: titles) == [2])
    #expect(rankCommands(query: "zz", titles: titles) == [])
}

@Test func draggingIntoThePaneCentreStacksAndOntoAnEdgePreviewsTheHalf() {
    var model = twoPanes()
    #expect(model.dropTarget(for: 1, x: 625, y: 400, in: screen) == DropTarget(pane: 1, zone: .stack, frame: Rect(x: 250, y: 0, width: 750, height: 800)))
    #expect(model.dropTarget(for: 2, x: 625, y: 400, in: screen) == nil)
    #expect(model.dropTarget(for: 1, x: 950, y: 400, in: screen) == DropTarget(pane: 1, zone: .edge(.right), frame: Rect(x: 625, y: 0, width: 375, height: 800)))
    #expect(model.dropTarget(for: 1, x: 125, y: 780, in: screen) == nil)
    #expect(model.dropTarget(for: 2, x: 625, y: 780, in: screen)?.zone == .edge(.down))
    #expect(model.dropTarget(for: 2, x: 625, y: 750, in: screen) == nil)
    #expect(model.dropTarget(for: 1, x: 625, y: 100, in: screen)?.zone == .stack)
    #expect(model.dropTarget(for: 1, x: 625, y: 30, in: screen)?.zone == .edge(.up))
    #expect(model.dropTarget(for: 1, x: 400, y: 400, in: screen)?.zone == .edge(.left))
    model.focus(2)
    model.toggleZoom()
    #expect(model.dropTarget(for: 1, x: 625, y: 400, in: screen) == nil)
}

@Test func droppingOnAnEdgeSplitsThePaneSideBySide() throws {
    var model = twoPanes()
    let left = try #require(model.dropTarget(for: 1, x: 300, y: 400, in: screen))
    try model.drop(1, on: left)
    #expect(model.panes.map(\.windows) == [[], [1], [2, 3]])
    guard case .split(let row) = model.root else { Issue.record("root should be a split"); return }
    #expect(row.fractions == [0.25, 0.375, 0.375])
    #expect(model.windowFrames(in: screen)[1] == left.frame)
    #expect(model.focusedWindow == 1)

    let below = try #require(model.dropTarget(for: 2, x: 800, y: 785, in: screen))
    try model.drop(2, on: below)
    #expect(model.panes.map(\.windows) == [[], [1], [3], [2]])
    #expect(model.windowFrames(in: screen)[2] == below.frame)

    let stack = try #require(model.dropTarget(for: 2, x: 437, y: 400, in: screen))
    try model.drop(2, on: stack)
    #expect(model.panes.map(\.windows) == [[], [2, 1], [3], []])
}

@Test func activatingAnAppBringsItsFrontmostWindowToTheTopOfEveryPaneHoldingOne() throws {
    var model = twoPanes()
    model.sync([window(1, "OpenCode"), window(2, "Chrome"), window(3, "Notes"), window(4, "Chrome"), window(5, "Chrome"), window(6, "Chrome")])
    let other = try model.createWorkspace(name: "Other", root: .pane(PaneSpec(windows: [6])))
    try model.unassign(windows: [6])
    model.focus(1)
    model.focus(3)
    #expect(model.panes.map(\.windows) == [[1, 4, 5], [3, 2]])

    model.focus(2)
    model.activate([5, 6, 2, 4])
    #expect(model.panes.map(\.windows) == [[5, 1, 4], [2, 3]])
    #expect(model.focusedPane == 1 && model.focusedWindow == 2)
    #expect(model.current == 0)
    #expect(model.workspaces.first { $0.id == other }?.root.panes.map(\.windows) == [[6]])

    model.activate([1])
    #expect(model.panes.map(\.windows) == [[1, 5, 4], [2, 3]])
    #expect(model.focusedPane == 1)
}
