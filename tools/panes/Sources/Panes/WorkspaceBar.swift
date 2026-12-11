import AppKit
import PanesCore
import SwiftUI

struct WorkspaceBar: View {
    @ObservedObject var mode: PaneMode
    let model: Model

    static let height: CGFloat = 72

    var body: some View {
        ScrollViewReader { scroller in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(model.workspaces.enumerated()), id: \.element.id) { index, workspace in
                        WorkspaceItem(mode: mode, model: model, workspace: workspace, number: index + 1)
                            .id(workspace.id)
                    }
                    newItem
                }
                .padding(.horizontal, 12)
            }
            .onAppear { scroller.scrollTo(model.current) }
            .onChange(of: model.current) { id in scroller.scrollTo(id) }
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.height)
        .background(Rectangle().fill(.ultraThinMaterial))
        .background(Color(white: 0.07, opacity: 0.85))
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.2)).frame(height: 1 / (NSScreen.screens.first?.backingScaleFactor ?? 1)) }
    }

    private var newItem: some View {
        let shape = RoundedRectangle(cornerRadius: 8)
        return Button { mode.newWorkspace() } label: {
            Label("New", systemImage: "plus")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.6))
                .frame(width: 90, height: 52)
                .overlay(shape.stroke(Color.white.opacity(0.25), style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                .contentShape(shape)
        }
        .buttonStyle(.plain)
    }
}

private struct WorkspaceItem: View {
    @ObservedObject var mode: PaneMode
    let model: Model
    let workspace: Workspace
    let number: Int
    @FocusState private var editing: Bool

    private var current: Bool { workspace.id == model.current }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 8) }

    var body: some View {
        HStack(spacing: 8) {
            MiniMap(workspace: workspace)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(number)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(Color.white.opacity(0.55))
                if mode.renaming == workspace.id {
                    TextField("Name", text: $mode.draft)
                        .textFieldStyle(.plain)
                        .focused($editing)
                        .onSubmit { mode.commitRename() }
                        .onAppear { editing = true }
                } else {
                    Text(workspace.name)
                        .fontWeight(.semibold)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .onTapGesture(count: 2) { mode.beginRename(workspace.id) }
                        .onTapGesture { mode.switchTo(workspace.id) }
                }
            }
            .font(.system(size: 13))
            .frame(width: 90, alignment: .leading)
        }
        .padding(.horizontal, 8)
        .frame(height: 52)
        .background(shape.fill(current ? Color.accentColor.opacity(0.22) : Color.white.opacity(0.04)))
        .overlay(shape.stroke(current ? Color.accentColor : Color.white.opacity(0.15), lineWidth: current ? 3 : 1))
        .contentShape(shape)
        .onTapGesture { mode.switchTo(workspace.id) }
        .contextMenu {
            Button("Rename") { mode.beginRename(workspace.id) }
            Button("Close Workspace") { mode.deleteWorkspace(workspace.id) }
                .disabled(model.workspaces.count < 2)
        }
    }
}

private struct MiniMap: View {
    let workspace: Workspace

    private let size = CGSize(width: 64, height: 38)

    var body: some View {
        let cells = workspace.root.paneRects(in: Rect(x: 0, y: 0, width: size.width, height: size.height))
        ZStack(alignment: .topLeading) {
            ForEach(Array(cells.enumerated()), id: \.offset) { _, cell in
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color.white.opacity(cell.pane.id == workspace.focusedPane ? 0.45 : 0.22))
                    .frame(width: max(cell.rect.width - 2, 0), height: max(cell.rect.height - 2, 0))
                    .position(x: cell.rect.x + cell.rect.width / 2, y: cell.rect.y + cell.rect.height / 2)
            }
        }
        .frame(width: size.width, height: size.height)
    }
}
