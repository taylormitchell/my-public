import AppKit
import PanesCore

final class StatusMenu: NSObject, NSMenuDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let wm: WindowManager
    private let registry: ActionRegistry
    private static let topActions: [(name: String, title: String)] = [("open-config", "Configure Panes…"), ("pane-mode", "Pane Mode")]

    init(wm: WindowManager, registry: ActionRegistry) {
        self.wm = wm
        self.registry = registry
        super.init()
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        updateIcon()
    }

    func updateIcon() {
        item.button?.image = NSImage(systemSymbolName: "rectangle.split.2x1", accessibilityDescription: "Panes")
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        updateIcon()

        for (name, title) in Self.topActions {
            guard let action = registry.action(named: name) else { continue }
            menu.addItem(actionItem(action, title: title))
        }
        menu.addItem(.separator())

        if !wm.active {
            let grant = NSMenuItem(title: "Grant Accessibility access", action: #selector(openAccessibilitySettings), keyEquivalent: "")
            grant.target = self
            menu.addItem(grant)
            menu.addItem(.separator())
        }

        let state = wm.model.state()
        menu.addItem(header("Workspaces"))
        for (position, workspace) in state.workspaces.enumerated() {
            let entry = NSMenuItem(title: workspace.name, action: #selector(switchWorkspace(_:)), keyEquivalent: "")
            if let shortcut = registry.action(named: "switch-workspace-\(position + 1)")?.shortcut {
                entry.keyEquivalent = shortcut.menuKey
                entry.keyEquivalentModifierMask = shortcut.modifierMask
            }
            entry.representedObject = workspace.id
            entry.state = workspace.current ? .on : .off
            entry.indentationLevel = 1
            entry.target = self
            menu.addItem(entry)
        }
        if let newWorkspace = registry.action(named: "new-workspace") { menu.addItem(actionItem(newWorkspace, title: "New Workspace")) }
        menu.addItem(.separator())
        for (position, pane) in state.panes.enumerated() {
            let entry = header(paneTitle(pane, number: position + 1, count: state.panes.count))
            entry.state = pane.id == state.focusedPane ? .on : .off
            menu.addItem(entry)
            for (position, window) in pane.windows.enumerated() {
                menu.addItem(windowItem(window, checked: position == 0))
            }
        }
        if !state.unassigned.isEmpty {
            menu.addItem(header("Unassigned"))
            for window in state.unassigned { menu.addItem(windowItem(window, checked: false)) }
        }
        if !state.floating.isEmpty {
            menu.addItem(header("Floating"))
            for window in state.floating { menu.addItem(windowItem(window, checked: false)) }
        }

        menu.addItem(.separator())
        for action in registry.actions where Self.listsInMenu(action) {
            menu.addItem(actionItem(action, title: action.name == "zoom" && state.zoomedPane != nil ? "Unzoom pane" : action.title))
        }
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit Panes", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
    }

    private static func listsInMenu(_ action: Action) -> Bool {
        !topActions.contains { $0.name == action.name } && action.name != "new-workspace" && !action.name.hasPrefix("switch-workspace-")
    }

    private func actionItem(_ action: Action, title: String) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: #selector(runAction(_:)), keyEquivalent: action.shortcut?.menuKey ?? "")
        entry.keyEquivalentModifierMask = action.shortcut?.modifierMask ?? []
        entry.representedObject = action.name
        entry.target = self
        return entry
    }

    private func paneTitle(_ pane: PaneView, number: Int, count: Int) -> String {
        guard count > 1 else { return "Pane \(number)" }
        let frame = pane.frame
        let eps = 1e-6
        var parts: [String] = []
        if frame.y < eps && frame.height < 1 - eps { parts.append("top") }
        if frame.y + frame.height > 1 - eps && frame.height < 1 - eps { parts.append("bottom") }
        if frame.x < eps && frame.width < 1 - eps { parts.append("left") }
        if frame.x + frame.width > 1 - eps && frame.width < 1 - eps { parts.append("right") }
        parts.append("\(Int((frame.width * frame.height * 100).rounded()))%")
        return "Pane \(number) (\(parts.joined(separator: " ")))"
    }

    private func header(_ title: String) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        entry.isEnabled = false
        return entry
    }

    private func windowItem(_ window: WindowView, checked: Bool) -> NSMenuItem {
        let title = window.title.isEmpty ? window.app : "\(window.app) — \(window.title)"
        let entry = NSMenuItem(title: String(title.prefix(70)), action: #selector(focusWindow(_:)), keyEquivalent: "")
        entry.representedObject = window.id
        entry.state = checked ? .on : .off
        entry.indentationLevel = 1
        entry.target = self
        return entry
    }

    @objc private func focusWindow(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? Int else { return }
        _ = wm.focusAndRaise(id)
    }

    @objc private func switchWorkspace(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? Int else { return }
        wm.switchWorkspace(id)
    }

    @objc private func runAction(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        registry.action(named: name)?.run()
    }

    @objc private func openAccessibilitySettings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}
