import AppKit
import Carbon.HIToolbox
import PanesCore
import SwiftUI

final class OverlayPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

final class PaneMode: ObservableObject {
    let wm: WindowManager
    let commands: Commands
    @Published var barOpen = false
    @Published var helpOpen = false
    @Published var commandOpen = false
    @Published var scripts: [ScriptCommand] = []
    @Published var inputFor: ScriptCommand?
    @Published var query = "" { didSet { selected = 0 } }
    @Published var selected = 0
    @Published var renaming: WorkspaceID?
    @Published var draft = ""
    @Published var toast: String?
    @Published var leaving = false

    private(set) var panel: OverlayPanel?
    private var keyMonitor: Any?
    private var previousApp: NSRunningApplication?
    private var enteredPane: PaneID?
    private var enteredWindow: WindowID?
    private var enteredWorkspace: WorkspaceID?
    private var toastCount = 0

    init(wm: WindowManager, commands: Commands) {
        self.wm = wm
        self.commands = commands
        NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard self?.leaving == false else { return }
            self?.close(refocus: false)
        }
    }

    var isOpen: Bool { panel?.isVisible == true }

    var currentWorkspace: (number: Int, name: String) {
        let model = wm.model
        let position = model.workspaces.firstIndex { $0.id == model.current } ?? 0
        return (position + 1, model.workspaces[position].name)
    }

    func toggle() {
        if isOpen && !leaving { exit() } else { open() }
    }

    private func open() {
        wm.refresh()
        previousApp = NSWorkspace.shared.frontmostApplication
        enteredPane = wm.model.focusedPane
        enteredWindow = wm.model.focusedWindow
        enteredWorkspace = wm.model.current
        barOpen = false
        helpOpen = false
        commandOpen = false
        renaming = nil
        toast = nil
        leaving = false
        wm.holdsFocus = true
        let panel = panel ?? makePanel()
        self.panel = panel
        panel.ignoresMouseEvents = false
        panel.setFrame(NSScreen.screens[0].visibleFrame, display: true)
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.handle(event) == true ? nil : event
        }
    }

    func close(refocus: Bool) {
        guard isOpen else { return }
        leaving = false
        commandOpen = false
        toast = nil
        panel?.orderOut(nil)
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        keyMonitor = nil
        wm.holdsFocus = false
        guard refocus else { return }
        let model = wm.model
        let target = model.focusedPane == enteredPane ? enteredWindow : model.pane(model.focusedPane)?.windows.first
        if let target { wm.focus(target) } else { previousApp?.activate(options: []) }
    }

    private func makePanel() -> OverlayPanel {
        let panel = OverlayPanel(contentRect: .zero, styleMask: [.borderless], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let host = NSHostingView(rootView: OverlayView(wm: wm, mode: self))
        host.sizingOptions = []
        panel.contentView = host
        return panel
    }

    private func handle(_ event: NSEvent) -> Bool {
        guard event.window === panel else { return false }
        if event.keyCode == kVK_Escape {
            escape()
            return true
        }
        if commandOpen { return commandKey(event) }
        guard renaming == nil, event.modifierFlags.isDisjoint(with: [.command, .control, .option]) else { return false }
        let key = keyName(event)
        if key == "?" { toggleHelp(); return true }
        helpOpen = false
        if key == " " { openCommand() } else if barOpen { barKey(key) } else { paneKey(key) }
        return true
    }

    private func commandKey(_ event: NSEvent) -> Bool {
        let control = event.modifierFlags.contains(.control)
        switch Int(event.keyCode) {
        case kVK_UpArrow: moveCommand(-1)
        case kVK_DownArrow: moveCommand(1)
        case kVK_ANSI_P where control: moveCommand(-1)
        case kVK_ANSI_N where control: moveCommand(1)
        case kVK_Return, kVK_ANSI_KeypadEnter: runCommand(at: selected)
        default: return false
        }
        return true
    }

    private func keyName(_ event: NSEvent) -> String {
        switch Int(event.keyCode) {
        case kVK_LeftArrow: return "left"
        case kVK_RightArrow: return "right"
        case kVK_UpArrow: return "up"
        case kVK_DownArrow: return "down"
        case kVK_Return, kVK_ANSI_KeypadEnter: return "enter"
        case kVK_Tab: return "tab"
        default: return event.characters ?? ""
        }
    }

    private func paneKey(_ key: String) {
        switch key {
        case "h", "left": focus(.left)
        case "l", "right": focus(.right)
        case "j", "down": focus(.down)
        case "k", "up": focus(.up)
        case "|", "\\": split(.horizontal)
        case "-": split(.vertical)
        case "x": closePane()
        case "z": toggleZoom()
        case "tab", "w": toggleBar()
        default:
            if let number = Int(key), number > 0 { focusPane(number: number) }
        }
    }

    private func barKey(_ key: String) {
        switch key {
        case "h", "k", "left", "up": moveSelection(-1)
        case "l", "j", "right", "down": moveSelection(1)
        case "enter": exit()
        case "n": newWorkspace()
        case "r": beginRename(wm.model.current)
        case "x": deleteWorkspace(wm.model.current)
        case "tab", "w": toggleBar()
        default:
            if let number = Int(key), wm.model.workspaces.indices.contains(number - 1) { wm.switchWorkspace(wm.model.workspaces[number - 1].id) }
        }
    }

    func escape() {
        if inputFor != nil {
            inputFor = nil
            query = ""
        } else if commandOpen {
            closeCommand()
        } else if renaming != nil {
            endRename()
        } else if helpOpen {
            helpOpen = false
        } else {
            exit()
        }
    }

    func select(_ pane: PaneID) {
        if barOpen { toggleBar() }
        wm.edit { try $0.select(pane: pane) }
    }

    func focus(_ direction: Direction) {
        let model = wm.model
        if let next = model.neighbour(of: model.focusedPane, direction: direction) { select(next) }
    }

    func focusPane(number: Int) {
        let panes = wm.model.panes
        if panes.indices.contains(number - 1) { select(panes[number - 1].id) }
    }

    func split(_ axis: PanesCore.Axis) {
        wm.edit { try $0.select(pane: try $0.split(pane: $0.focusedPane, axis: axis)) }
    }

    func closePane() {
        guard wm.model.panes.count > 1 else { return flash("Last pane") }
        wm.edit { try $0.remove(pane: $0.focusedPane) }
    }

    func toggleZoom() {
        wm.edit { $0.toggleZoom() }
    }

    func toggleHelp() {
        helpOpen.toggle()
    }

    func toggleBar() {
        if barOpen { endRename() }
        withAnimation(.easeOut(duration: 0.15)) { barOpen.toggle() }
    }

    func moveSelection(_ step: Int) {
        let ids = wm.model.workspaces.map(\.id)
        guard let position = ids.firstIndex(of: wm.model.current) else { return }
        wm.switchWorkspace(ids[(position + step + ids.count) % ids.count])
    }

    func switchTo(_ id: WorkspaceID) {
        wm.switchWorkspace(id)
        exit()
    }

    func newWorkspace(name: String? = nil) {
        wm.newWorkspace(name: name)
        let (number, name) = currentWorkspace
        flash("Workspace \(number): \(name)")
    }

    func deleteWorkspace(_ id: WorkspaceID) {
        guard wm.model.workspaces.count > 1 else { return flash("Last workspace") }
        wm.deleteWorkspace(id)
    }

    func beginRename(_ id: WorkspaceID) {
        draft = wm.model.workspaces.first { $0.id == id }?.name ?? ""
        renaming = id
    }

    func commitRename() {
        if let id = renaming { wm.renameWorkspace(id, name: draft) }
        endRename()
    }

    private func endRename() {
        guard renaming != nil else { return }
        renaming = nil
        panel?.makeFirstResponder(nil)
    }

    func exit() {
        guard wm.model.current != enteredWorkspace else { return close(refocus: true) }
        leave()
    }

    private func leave() {
        barOpen = false
        commandOpen = false
        renaming = nil
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        keyMonitor = nil
        leaving = true
        panel?.ignoresMouseEvents = true
        wm.holdsFocus = false
        if let top = wm.model.pane(wm.model.focusedPane)?.windows.first { wm.focus(top) }
        let (number, name) = currentWorkspace
        flash("Workspace \(number): \(name)")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [weak self] in
            if self?.leaving == true { self?.close(refocus: false) }
        }
    }

    private func flash(_ text: String) {
        toast = text
        toastCount += 1
        let count = toastCount
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak self] in
            if self?.toastCount == count { self?.toast = nil }
        }
    }
}
