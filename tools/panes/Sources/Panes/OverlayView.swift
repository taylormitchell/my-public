import AppKit
import PanesCore
import SwiftUI

struct OverlayView: View {
    @ObservedObject var wm: WindowManager
    @ObservedObject var mode: PaneMode
    @State private var preview: Model?

    private var model: Model { preview ?? wm.model }

    var body: some View {
        GeometryReader { proxy in
            let area = Rect(x: 0, y: 0, width: proxy.size.width, height: proxy.size.height)
            let zoomed = model.zoomedPane
            let frames = zoomed.map { [$0: area] } ?? model.paneFrames(in: area)
            ZStack(alignment: .topLeading) {
                Color.black.opacity(0.25)
                ForEach(Array(model.panes.enumerated()), id: \.element.id) { index, pane in
                    if let frame = frames[pane.id] {
                        OverlayPane(wm: wm, mode: mode, model: model, pane: pane, number: index + 1, zoomed: zoomed == pane.id)
                            .saturation(mode.barOpen ? 0 : 1)
                            .opacity(mode.barOpen ? 0.35 : 1)
                            .animation(.easeOut(duration: 0.15), value: mode.barOpen)
                            .frame(width: max(frame.width - 8, 0), height: max(frame.height - 8, 0))
                            .position(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
                    }
                }
                ForEach(zoomed == nil ? model.dividers(in: area) : [], id: \.handleID) { divider in
                    OverlayDivider(divider: divider) { point in
                        var next = wm.model
                        next.moveDivider(at: divider.path, index: divider.index, to: coordinate(point, divider), in: area)
                        preview = next
                    } onEnd: { point in
                        preview = nil
                        wm.edit { $0.moveDivider(at: divider.path, index: divider.index, to: coordinate(point, divider), in: area) }
                    }
                }
            }
            .coordinateSpace(name: "overlay")
            .opacity(mode.leaving ? 0 : 1)
        }
        .ignoresSafeArea()
        .overlay(alignment: .bottom) {
            if !mode.leaving {
                VStack(spacing: 10) {
                    if mode.barOpen {
                        WorkspaceBar(mode: mode, model: wm.model)
                            .transition(.move(edge: .bottom))
                    }
                }
            }
        }
        .overlay(alignment: .top) {
            let workspace = mode.currentWorkspace
            if !mode.leaving {
                VStack(spacing: 6) {
                    Text("\(workspace.number)  \(workspace.name)")
                        .font(.system(size: 28, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .padding(.horizontal, 28)
                        .padding(.vertical, 10)
                        .background(Capsule().fill(.ultraThinMaterial))
                        .background(Capsule().fill(Color(white: 0.07, opacity: 0.6)))
                        .overlay(Capsule().stroke(Color.white.opacity(0.2)))
                    Button { mode.toggleHelp() } label: {
                        Text("? help").font(.system(size: 12)).foregroundStyle(Color.white.opacity(0.7))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.top, 24)
            }
        }
        .overlay {
            if mode.helpOpen && !mode.leaving {
                HelpCard(sections: [("Panes", mode.paneHints), ("Workspace bar", mode.barHints)]) { mode.toggleHelp() }
            }
        }
        .overlay {
            if mode.commandOpen && !mode.leaving {
                CommandBar(mode: mode)
            }
        }
        .overlay(alignment: .top) {
            if let toast = mode.toast {
                Text(toast)
                    .font(.system(size: 13))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color(white: 0.07, opacity: 0.92)))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.2)))
                    .padding(.top, 84)
            }
        }
    }

    private func coordinate(_ point: CGPoint, _ divider: SplitDivider) -> Double {
        divider.axis == .horizontal ? point.x : point.y
    }
}

private struct OverlayDivider: View {
    let divider: SplitDivider
    let onDrag: (CGPoint) -> Void
    let onEnd: (CGPoint) -> Void
    @State private var hovering = false
    @State private var dragging = false

    private let thickness: CGFloat = 12

    var body: some View {
        let horizontal = divider.axis == .horizontal
        ZStack {
            Color.clear
            Capsule()
                .fill(Color.accentColor)
                .frame(width: horizontal ? 4 : max(divider.span.width - 16, 0), height: horizontal ? max(divider.span.height - 16, 0) : 4)
                .opacity(hovering || dragging ? 0.9 : 0)
        }
        .frame(width: horizontal ? thickness : divider.span.width, height: horizontal ? divider.span.height : thickness)
        .contentShape(Rectangle())
        .onHover(perform: setHovering)
        .gesture(
            DragGesture(minimumDistance: 1, coordinateSpace: .named("overlay"))
                .onChanged {
                    dragging = true
                    onDrag($0.location)
                }
                .onEnded {
                    dragging = false
                    onEnd($0.location)
                }
        )
        .onDisappear { setHovering(false) }
        .position(
            x: horizontal ? divider.position : divider.span.x + divider.span.width / 2,
            y: horizontal ? divider.span.y + divider.span.height / 2 : divider.position
        )
    }

    private func setHovering(_ inside: Bool) {
        guard inside != hovering else { return }
        hovering = inside
        if inside {
            (divider.axis == .horizontal ? NSCursor.resizeLeftRight : NSCursor.resizeUpDown).push()
        } else {
            NSCursor.pop()
        }
    }
}

private struct OverlayPane: View {
    @ObservedObject var wm: WindowManager
    let mode: PaneMode
    let model: Model
    let pane: Pane
    let number: Int
    let zoomed: Bool
    @State private var hovering = false

    private var focused: Bool { model.focusedPane == pane.id }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 10) }

    var body: some View {
        ZStack {
            shape.fill(focused ? Color.accentColor.opacity(0.22) : Color.white.opacity(0.1))
            shape.stroke(focused ? Color.accentColor : Color.white.opacity(0.5), lineWidth: focused ? 3 : 1)
            HStack(alignment: .top, spacing: 12) {
                Text("\(number)")
                    .font(.system(size: 96, weight: .semibold))
                    .minimumScaleFactor(0.3)
                    .lineLimit(1)
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.5), radius: 6, y: 2)
                if zoomed {
                    Text("ZOOMED")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Color.accentColor))
                        .padding(.top, 14)
                }
            }
            if hovering {
                HStack(spacing: 8) {
                    splitButton("rectangle.split.2x1", help: "Split Right", axis: .horizontal)
                    splitButton("rectangle.split.1x2", help: "Split Down", axis: .vertical)
                }
                .offset(y: 76)
            }
        }
        .contentShape(shape)
        .onHover { hovering = $0 }
        .onTapGesture { mode.select(pane.id) }
        .contextMenu {
            Button("Split Right") { split(.horizontal) }
            Button("Split Down") { split(.vertical) }
            Button("Close Pane") { wm.edit { try $0.remove(pane: pane.id) } }
                .disabled(model.panes.count < 2)
        }
    }

    private func split(_ axis: PanesCore.Axis) {
        wm.edit { try $0.split(pane: pane.id, axis: axis) }
    }

    private func splitButton(_ symbol: String, help: String, axis: PanesCore.Axis) -> some View {
        Button { split(axis) } label: {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 36, height: 28)
                .background(RoundedRectangle(cornerRadius: 6).fill(Color.white.opacity(0.22)))
        }
        .buttonStyle(.plain)
        .help(help)
    }
}

struct HintKey {
    let label: String
    var action: (() -> Void)?
}

struct Hint {
    let keys: [HintKey]
    let label: String

    init(_ key: String, _ label: String, _ action: (() -> Void)? = nil) {
        keys = [HintKey(label: key, action: action)]
        self.label = label
    }

    init(keys: [HintKey], _ label: String) {
        self.keys = keys
        self.label = label
    }
}

extension PaneMode {
    var paneHints: [Hint] {
        [
            Hint(keys: ([("h", .left), ("j", .down), ("k", .up), ("l", .right)] as [(String, Direction)]).map { key, direction in HintKey(label: key) { self.focus(direction) } }, "focus"),
            Hint("|", "split right") { self.split(.horizontal) },
            Hint("-", "split down") { self.split(.vertical) },
            Hint("x", "close pane") { self.closePane() },
            Hint("z", "zoom pane") { self.toggleZoom() },
            Hint(keys: numberKeys(wm.model.panes.count) { self.focusPane(number: $0) }, "pane"),
            Hint("w", "workspaces") { self.toggleBar() },
            Hint("space", "command bar") { self.openCommand() },
            Hint("?", "help") { self.toggleHelp() },
            Hint("esc", "exit") { self.exit() },
        ]
    }

    var barHints: [Hint] {
        [
            Hint(keys: [HintKey(label: "h") { self.moveSelection(-1) }, HintKey(label: "l") { self.moveSelection(1) }], "switch"),
            Hint("⏎", "exit") { self.exit() },
            Hint(keys: numberKeys(wm.model.workspaces.count) { self.wm.switchWorkspace(self.wm.model.workspaces[$0 - 1].id) }, "jump"),
            Hint("n", "new") { self.newWorkspace() },
            Hint("r", "rename") { self.beginRename(self.wm.model.current) },
            Hint("x", "close workspace") { self.deleteWorkspace(self.wm.model.current) },
            Hint("w", "back to panes") { self.toggleBar() },
            Hint("space", "command bar") { self.openCommand() },
            Hint("esc", "exit") { self.exit() },
        ]
    }

    private func numberKeys(_ count: Int, _ run: @escaping (Int) -> Void) -> [HintKey] {
        (0..<min(count, 9)).map { index in HintKey(label: "\(index + 1)") { run(index + 1) } }
    }
}

struct HintRow: View {
    let hints: [Hint]

    var body: some View {
        HStack(spacing: 16) {
            ForEach(Array(hints.enumerated()), id: \.offset) { _, hint in
                HStack(spacing: 6) {
                    ForEach(Array(hint.keys.enumerated()), id: \.offset) { _, key in
                        chip(key.label, key.action)
                    }
                    if hint.keys.count == 1, let action = hint.keys[0].action {
                        Button(action: action) { Text(hint.label).foregroundStyle(.white) }.buttonStyle(.plain)
                    } else {
                        Text(hint.label).foregroundStyle(.white)
                    }
                }
            }
        }
        .font(.system(size: 12))
        .lineLimit(1)
        .fixedSize()
    }

    @ViewBuilder
    private func chip(_ label: String, _ action: (() -> Void)?) -> some View {
        let text = Text(label)
            .font(.system(size: 12, design: .monospaced))
            .lineLimit(1)
            .fixedSize()
            .foregroundStyle(Color.white.opacity(0.75))
            .padding(.horizontal, 5)
            .padding(.vertical, 1)
            .background(RoundedRectangle(cornerRadius: 4).fill(Color.white.opacity(0.12)))
            .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.white.opacity(0.2)))
        if let action {
            Button(action: action) { text }.buttonStyle(.plain)
        } else {
            text
        }
    }
}

private struct HelpCard: View {
    let sections: [(String, [Hint])]
    let dismiss: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.3).contentShape(Rectangle()).onTapGesture(perform: dismiss)
            HStack(alignment: .top, spacing: 40) {
                ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                    VStack(alignment: .leading, spacing: 10) {
                        Text(section.0.uppercased())
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Color.accentColor)
                        ForEach(Array(section.1.enumerated()), id: \.offset) { _, hint in
                            HintRow(hints: [hint])
                        }
                    }
                }
            }
            .padding(24)
            .fixedSize()
            .background(RoundedRectangle(cornerRadius: 14).fill(Color(white: 0.07, opacity: 0.96)))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.white.opacity(0.2)))
            .shadow(color: .black.opacity(0.5), radius: 30, y: 10)
        }
    }
}
