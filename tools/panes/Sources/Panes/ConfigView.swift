import AppKit
import PanesCore
import SwiftUI
import UniformTypeIdentifiers

struct WindowDrag: Codable, Transferable {
    var ids: [WindowID]

    static var transferRepresentation: some TransferRepresentation {
        CodableRepresentation(contentType: .json)
    }
}

enum AppIcons {
    private static var cache: [String: NSImage] = [:]

    static func icon(for bundleId: String) -> NSImage {
        if let cached = cache[bundleId] { return cached }
        let found = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first?.icon
            ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId).map { NSWorkspace.shared.icon(forFile: $0.path) }
            ?? NSImage(systemSymbolName: "macwindow", accessibilityDescription: nil)!
        cache[bundleId] = found
        return found
    }
}

private struct AppIcon: View {
    let bundleId: String
    let size: CGFloat

    var body: some View {
        Image(nsImage: AppIcons.icon(for: bundleId)).resizable().frame(width: size, height: size)
    }
}

extension WindowManager {
    func edit(_ change: (inout Model) throws -> Void) {
        perform { model in
            try? change(&model)
            return nil
        }
    }
}

private struct WindowEntry: Identifiable {
    let info: WindowInfo
    let paneNumber: Int?
    let floats: Bool

    var id: WindowID { info.id }
    var label: String { info.title.isEmpty ? info.app : info.title }
}

private struct AppGroup: Identifiable {
    let app: String
    let rows: [WindowEntry]

    var id: String { app }
}

private func entries(of model: Model) -> [WindowEntry] {
    let unassigned = Set(model.unassigned)
    let panes = model.panes.map(\.id)
    return model.windows.values
        .sorted { ($0.app.lowercased(), $0.title, $0.id) < ($1.app.lowercased(), $1.title, $1.id) }
        .map { info in
            let number = model.paneID(containing: info.id).flatMap { panes.firstIndex(of: $0) }.map { $0 + 1 }
            return WindowEntry(info: info, paneNumber: number, floats: number == nil && !unassigned.contains(info.id))
        }
}

private func merged(_ selection: Set<WindowID>, scope: Set<WindowID>, new: Set<WindowID>) -> Set<WindowID> {
    guard new != selection.intersection(scope) else { return selection }
    let extending = !NSEvent.modifierFlags.intersection([.command, .shift]).isEmpty
    return extending ? selection.subtracting(scope).union(new) : new
}

private func dragIDs(for id: WindowID, selection: Set<WindowID>, model: Model, paneOrder: Bool) -> [WindowID] {
    guard selection.contains(id) else { return [id] }
    let sidebar = entries(of: model).filter { !$0.floats }.map(\.id).filter(selection.contains)
    guard paneOrder else { return sidebar }
    let inPanes = model.panes.flatMap(\.windows).filter(selection.contains)
    return inPanes + sidebar.filter { !inPanes.contains($0) }
}

struct ConfigView: View {
    @ObservedObject var wm: WindowManager
    @State private var selection = Set<WindowID>()

    var body: some View {
        HStack(spacing: 0) {
            Miniature(wm: wm, selection: $selection)
                .padding(16)
            Divider()
            Sidebar(wm: wm, selection: $selection).frame(width: 300)
        }
    }
}

private struct Miniature: View {
    @ObservedObject var wm: WindowManager
    @Binding var selection: Set<WindowID>
    @State private var preview: Model?

    private var model: Model { preview ?? wm.model }

    var body: some View {
        GeometryReader { proxy in
            let size = fit(proxy.size)
            let area = Rect(x: 0, y: 0, width: size.width, height: size.height)
            ZStack(alignment: .topLeading) {
                ForEach(Array(model.panes.enumerated()), id: \.element.id) { index, pane in
                    if let frame = model.paneFrames(in: area)[pane.id] {
                        PaneTile(wm: wm, model: model, pane: pane, number: index + 1, selection: $selection)
                            .frame(width: max(frame.width - 4, 0), height: max(frame.height - 4, 0))
                            .position(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
                    }
                }
                ForEach(model.dividers(in: area), id: \.handleID) { divider in
                    DividerHandle(divider: divider) { point in
                        var next = wm.model
                        next.moveDivider(at: divider.path, index: divider.index, to: coordinate(point, divider), in: area)
                        preview = next
                    } onEnd: { point in
                        preview = nil
                        wm.edit { $0.moveDivider(at: divider.path, index: divider.index, to: coordinate(point, divider), in: area) }
                    }
                }
            }
            .frame(width: size.width, height: size.height)
            .coordinateSpace(name: "miniature")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func coordinate(_ point: CGPoint, _ divider: SplitDivider) -> Double {
        divider.axis == .horizontal ? point.x : point.y
    }

    private func fit(_ available: CGSize) -> CGSize {
        let screen = wm.screenFrame
        let aspect = screen.width / screen.height
        let width = max(min(available.width, available.height * aspect), 0)
        return CGSize(width: width, height: width / aspect)
    }
}

extension SplitDivider {
    var handleID: String { "\(path)-\(index)" }
}

private struct DividerHandle: View {
    let divider: SplitDivider
    let onDrag: (CGPoint) -> Void
    let onEnd: (CGPoint) -> Void

    private let thickness: CGFloat = 10

    var body: some View {
        let horizontal = divider.axis == .horizontal
        Color.clear
            .frame(width: horizontal ? thickness : divider.span.width, height: horizontal ? divider.span.height : thickness)
            .contentShape(Rectangle())
            .onHover { inside in
                if inside {
                    (horizontal ? NSCursor.resizeLeftRight : NSCursor.resizeUpDown).push()
                } else {
                    NSCursor.pop()
                }
            }
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .named("miniature"))
                    .onChanged { onDrag($0.location) }
                    .onEnded { onEnd($0.location) }
            )
            .position(
                x: horizontal ? divider.position : divider.span.x + divider.span.width / 2,
                y: horizontal ? divider.span.y + divider.span.height / 2 : divider.position
            )
    }
}

private struct PaneTile: View {
    @ObservedObject var wm: WindowManager
    let model: Model
    let pane: Pane
    let number: Int
    @Binding var selection: Set<WindowID>
    @State private var targeted = false

    private var focused: Bool { model.focusedPane == pane.id }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 8) }

    private var paneSelection: Binding<Set<WindowID>> {
        Binding(
            get: { selection.intersection(pane.windows) },
            set: { selection = merged(selection, scope: Set(pane.windows), new: $0) }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Pane \(number)")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.top, 6)
                .padding(.bottom, 2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            List(selection: paneSelection) {
                ForEach(pane.windows, id: \.self) { id in
                    if let info = model.windows[id] {
                        windowRow(info, top: pane.windows.first == id)
                            .draggable(WindowDrag(ids: dragIDs(for: id, selection: selection, model: model, paneOrder: true)))
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .contextMenu(forSelectionType: WindowID.self) { ids in
                let targets = ids.isSubset(of: selection) ? selection : ids
                if !ids.isEmpty && !targets.isEmpty {
                    Button("Unassign") { wm.edit { try $0.unassign(windows: Array(targets)) } }
                    Divider()
                }
                paneMenu
            } primaryAction: { ids in
                if let id = ids.first { _ = wm.focusAndRaise(id) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(shape.fill(targeted ? Color.accentColor.opacity(0.4) : focused ? Color.accentColor.opacity(0.22) : Color(nsColor: .controlBackgroundColor)))
        .clipShape(shape)
        .overlay(shape.stroke(focused ? Color.accentColor : Color.secondary.opacity(0.4), lineWidth: focused ? 3 : 1))
        .contentShape(shape)
        .contextMenu { paneMenu }
        .dropDestination(for: WindowDrag.self) { drops, _ in
            let ids = drops.flatMap(\.ids)
            wm.edit { try $0.assign(windows: ids, to: pane.id) }
            return true
        } isTargeted: {
            targeted = $0
        }
    }

    @ViewBuilder private var paneMenu: some View {
        Button("Split Right") { wm.edit { try $0.split(pane: pane.id, axis: .horizontal) } }
        Button("Split Down") { wm.edit { try $0.split(pane: pane.id, axis: .vertical) } }
        Button("Remove Pane") { wm.edit { try $0.remove(pane: pane.id) } }
            .disabled(model.panes.count < 2)
        Button("Unassign Windows in Pane") { wm.edit { try $0.unassign(windows: pane.windows) } }
            .disabled(pane.windows.isEmpty)
    }

    private func windowRow(_ info: WindowInfo, top: Bool) -> some View {
        HStack(spacing: 4) {
            AppIcon(bundleId: info.bundleId, size: 14)
            Text(info.title.isEmpty ? info.app : info.title)
                .font(.system(size: 10, weight: top ? .bold : .regular))
                .foregroundStyle(top ? .primary : .secondary)
                .lineLimit(1)
        }
    }
}

private struct Sidebar: View {
    @ObservedObject var wm: WindowManager
    @Binding var selection: Set<WindowID>
    @State private var targeted = false

    private var all: [WindowEntry] { entries(of: wm.model) }
    private var managed: [WindowEntry] { all.filter { !$0.floats } }
    private var floating: [WindowEntry] { all.filter(\.floats) }

    private var groups: [AppGroup] {
        let byApp = Dictionary(grouping: managed, by: \.info.app)
        return byApp.keys.sorted { $0.lowercased() < $1.lowercased() }.map { AppGroup(app: $0, rows: byApp[$0] ?? []) }
    }

    private var selectionBinding: Binding<Set<WindowID>> {
        Binding(
            get: { selection },
            set: {
                let scope = Set(managed.map(\.id))
                selection = merged(selection, scope: scope, new: $0.intersection(scope))
            }
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            List(selection: selectionBinding) {
                ForEach(groups) { group in
                    Section {
                        ForEach(group.rows) { entry in
                            row(entry).draggable(WindowDrag(ids: dragIDs(for: entry.id, selection: selection, model: wm.model, paneOrder: false)))
                        }
                    } header: {
                        HStack(spacing: 6) {
                            if let first = group.rows.first { AppIcon(bundleId: first.info.bundleId, size: 14) }
                            Text(group.app)
                        }
                    }
                }
                if !floating.isEmpty {
                    Section("Floating") {
                        ForEach(floating) { entry in row(entry).opacity(0.45) }
                    }
                }
            }
            .listStyle(.inset)
            .contextMenu(forSelectionType: WindowID.self) { ids in
                let usable = ids.intersection(managed.map(\.id))
                if !usable.isEmpty {
                    Button("Unassign") { wm.edit { try $0.unassign(windows: Array(usable)) } }
                }
            } primaryAction: { ids in
                if let id = ids.first { _ = wm.focusAndRaise(id) }
            }
            unassignStrip
        }
    }

    private var unassignStrip: some View {
        Text("Drop here to unassign")
            .font(.callout)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(targeted ? Color.accentColor.opacity(0.25) : Color.secondary.opacity(0.08))
            .overlay(Rectangle().stroke(Color.secondary.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [4])))
            .dropDestination(for: WindowDrag.self) { drops, _ in
                let ids = drops.flatMap(\.ids)
                wm.edit { try $0.unassign(windows: ids) }
                return true
            } isTargeted: {
                targeted = $0
            }
    }

    private func row(_ entry: WindowEntry) -> some View {
        HStack(spacing: 6) {
            AppIcon(bundleId: entry.info.bundleId, size: 16)
            Text(entry.label).lineLimit(1)
            Spacer(minLength: 4)
            Text(entry.paneNumber.map { "Pane \($0)" } ?? (entry.floats ? "Floating" : "Unassigned"))
                .font(.caption2)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 6)
                .padding(.vertical, 1)
                .background(Capsule().fill(Color.secondary.opacity(0.15)))
        }
    }
}
