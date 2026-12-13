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

        menu.addItem(header("Workspaces"))
        for (position, workspace) in wm.model.workspaces.enumerated() {
            let entry = NSMenuItem(title: workspace.name, action: #selector(switchWorkspace(_:)), keyEquivalent: "")
            if let shortcut = registry.action(named: "switch-workspace-\(position + 1)")?.shortcut {
                entry.keyEquivalent = shortcut.menuKey
                entry.keyEquivalentModifierMask = shortcut.modifierMask
            }
            entry.representedObject = workspace.id
            entry.state = workspace.id == wm.model.current ? .on : .off
            entry.indentationLevel = 1
            entry.target = self
            menu.addItem(entry)
        }
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit Panes", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
    }

    private func actionItem(_ action: Action, title: String) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: #selector(runAction(_:)), keyEquivalent: action.shortcut?.menuKey ?? "")
        entry.keyEquivalentModifierMask = action.shortcut?.modifierMask ?? []
        entry.representedObject = action.name
        entry.target = self
        return entry
    }

    private func header(_ title: String) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        entry.isEnabled = false
        return entry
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
