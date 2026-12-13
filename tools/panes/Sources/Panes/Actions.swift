import AppKit
import Carbon.HIToolbox
import PanesCore

struct Shortcut {
    let modifiers: String
    let key: String
    let keyCode: Int

    var display: String { modifiers + (keyCode == kVK_Space ? key : key.uppercased()) }

    var menuKey: String {
        switch keyCode {
        case kVK_UpArrow: return String(UnicodeScalar(UInt32(NSUpArrowFunctionKey))!)
        case kVK_DownArrow: return String(UnicodeScalar(UInt32(NSDownArrowFunctionKey))!)
        case kVK_Space: return " "
        default: return key
        }
    }

    var carbonModifiers: UInt32 {
        var result = 0
        if modifiers.contains("⌃") { result |= controlKey }
        if modifiers.contains("⌥") { result |= optionKey }
        if modifiers.contains("⇧") { result |= shiftKey }
        if modifiers.contains("⌘") { result |= cmdKey }
        return UInt32(result)
    }

    var modifierMask: NSEvent.ModifierFlags {
        var result: NSEvent.ModifierFlags = []
        if modifiers.contains("⌃") { result.insert(.control) }
        if modifiers.contains("⌥") { result.insert(.option) }
        if modifiers.contains("⇧") { result.insert(.shift) }
        if modifiers.contains("⌘") { result.insert(.command) }
        return result
    }
}

struct Action {
    let name: String
    let title: String
    let description: String
    let shortcut: Shortcut?
    let run: () -> Void
}

final class ActionRegistry {
    let actions: [Action]

    init(wm: WindowManager) {
        let step = 50.0
        func resize(by points: Double) {
            let screen = Rect(wm.screenFrame)
            wm.perform { $0.resizeFocusedPane(by: points, in: screen); return nil }
        }
        let numberKeys = [kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5, kVK_ANSI_6, kVK_ANSI_7, kVK_ANSI_8, kVK_ANSI_9]
        let workspaceActions = numberKeys.enumerated().map { offset, keyCode in
            Action(
                name: "switch-workspace-\(offset + 1)", title: "Switch to workspace \(offset + 1)",
                description: "Switch to the workspace in position \(offset + 1) of the list. Does nothing when there are fewer workspaces.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: String(offset + 1), keyCode: keyCode)
            ) { wm.switchWorkspace(number: offset + 1) }
        }
        actions = [
            Action(
                name: "split-pane", title: "Split pane right",
                description: "Move the focused window into a new pane to the right of its pane, taking half of that pane's width.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "\\", keyCode: kVK_ANSI_Backslash)
            ) { wm.perform { $0.splitFocusedPane(.horizontal); return nil } },
            Action(
                name: "split-pane-down", title: "Split pane down",
                description: "Move the focused window into a new pane below its pane, taking half of that pane's height.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "-", keyCode: kVK_ANSI_Minus)
            ) { wm.perform { $0.splitFocusedPane(.vertical); return nil } },
            Action(
                name: "merge-pane", title: "Merge pane",
                description: "Remove the focused pane. Its windows go to the top of the previous sibling pane (the next one if it is first) and that sibling takes the space.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "m", keyCode: kVK_ANSI_M)
            ) { wm.perform { $0.mergePane(); return nil } },
            Action(
                name: "focus-pane-left", title: "Focus pane left",
                description: "Focus the top window of the pane to the left, wrapping around to the rightmost pane.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "h", keyCode: kVK_ANSI_H)
            ) { wm.perform { $0.focusPane(.left) } },
            Action(
                name: "focus-pane-right", title: "Focus pane right",
                description: "Focus the top window of the pane to the right, wrapping around to the leftmost pane.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "l", keyCode: kVK_ANSI_L)
            ) { wm.perform { $0.focusPane(.right) } },
            Action(
                name: "focus-pane-up", title: "Focus pane up",
                description: "Focus the top window of the pane above, wrapping around to the bottom pane.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "↑", keyCode: kVK_UpArrow)
            ) { wm.perform { $0.focusPane(.up) } },
            Action(
                name: "focus-pane-down", title: "Focus pane down",
                description: "Focus the top window of the pane below, wrapping around to the top pane.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "↓", keyCode: kVK_DownArrow)
            ) { wm.perform { $0.focusPane(.down) } },
            Action(
                name: "focus-next-in-pane", title: "Focus next window in pane",
                description: "Cycle the focused pane's stack forward.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "j", keyCode: kVK_ANSI_J)
            ) { wm.perform { $0.cycle(step: 1) } },
            Action(
                name: "focus-prev-in-pane", title: "Focus previous window in pane",
                description: "Cycle the focused pane's stack backward.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "k", keyCode: kVK_ANSI_K)
            ) { wm.perform { $0.cycle(step: -1) } },
            Action(
                name: "zoom", title: "Zoom pane",
                description: "Toggle full-screen view for the current workspace. While on, whichever pane has focus fills the screen and every other pane's windows are parked; focusing another window moves the full-screen view to its pane. Toggling again restores the split. Splitting or setLayout also turns it off.",
                shortcut: Shortcut(modifiers: "⌥", key: "\\", keyCode: kVK_ANSI_Backslash)
            ) { wm.perform { $0.toggleZoom(); return nil } },
            Action(
                name: "move-window-left", title: "Move window left",
                description: "Move the focused window to the top of the pane on the left; past the screen edge it gets a new pane at the left edge.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "h", keyCode: kVK_ANSI_H)
            ) { wm.perform { $0.moveFocusedWindow(.left); return nil } },
            Action(
                name: "move-window-right", title: "Move window right",
                description: "Move the focused window to the top of the pane on the right; past the screen edge it gets a new pane at the right edge.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "l", keyCode: kVK_ANSI_L)
            ) { wm.perform { $0.moveFocusedWindow(.right); return nil } },
            Action(
                name: "move-window-up", title: "Move window up",
                description: "Move the focused window to the top of the pane above; past the screen edge it gets a new pane at the top edge.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "k", keyCode: kVK_ANSI_K)
            ) { wm.perform { $0.moveFocusedWindow(.up); return nil } },
            Action(
                name: "move-window-down", title: "Move window down",
                description: "Move the focused window to the top of the pane below; past the screen edge it gets a new pane at the bottom edge.",
                shortcut: Shortcut(modifiers: "⌥⇧", key: "j", keyCode: kVK_ANSI_J)
            ) { wm.perform { $0.moveFocusedWindow(.down); return nil } },
            Action(
                name: "grow-pane", title: "Grow pane",
                description: "Make the focused pane 50 points larger along its parent split, taking the space from its neighbour.",
                shortcut: Shortcut(modifiers: "⌥", key: ".", keyCode: kVK_ANSI_Period)
            ) { resize(by: step) },
            Action(
                name: "shrink-pane", title: "Shrink pane",
                description: "Make the focused pane 50 points smaller along its parent split, giving the space to its neighbour.",
                shortcut: Shortcut(modifiers: "⌥", key: ",", keyCode: kVK_ANSI_Comma)
            ) { resize(by: -step) },
            Action(
                name: "toggle-float", title: "Toggle floating",
                description: "Float the focused window, leaving it where it is, or tile it again into the focused pane.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "f", keyCode: kVK_ANSI_F)
            ) { wm.perform { $0.toggleFloat(); return nil } },
            Action(
                name: "unassign-window", title: "Unassign window",
                description: "Take the focused window out of its pane and park it off-screen. It returns to the focused pane when it is focused by other means, such as Cmd-Tab, unless it is assigned to a pane first.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "u", keyCode: kVK_ANSI_U)
            ) { wm.perform { $0.unassignFocused() } },
            Action(
                name: "open-config", title: "Open configuration",
                description: "Open the Panes configuration window.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "p", keyCode: kVK_ANSI_P)
            ) { wm.onOpenConfig?() },
            Action(
                name: "pane-mode", title: "Pane mode",
                description: "Enter or leave pane mode: a full-screen overlay of the panes at their real positions with keys to move focus, split and close panes, and a workspace switcher. Esc leaves it.",
                shortcut: Shortcut(modifiers: "⌃", key: "Space", keyCode: kVK_Space)
            ) { wm.onTogglePaneMode?() },
            Action(
                name: "next-workspace", title: "Next workspace",
                description: "Switch to the next workspace in the list, wrapping around to the first.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "]", keyCode: kVK_ANSI_RightBracket)
            ) { wm.cycleWorkspace(step: 1) },
            Action(
                name: "prev-workspace", title: "Previous workspace",
                description: "Switch to the previous workspace in the list, wrapping around to the last.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "[", keyCode: kVK_ANSI_LeftBracket)
            ) { wm.cycleWorkspace(step: -1) },
            Action(
                name: "new-workspace", title: "New workspace",
                description: "Create a workspace with one empty pane, named Workspace N after its position, and switch to it.",
                shortcut: nil
            ) { wm.newWorkspace() },
            Action(
                name: "retile", title: "Retile",
                description: "Re-scan every window and apply the layout again.",
                shortcut: Shortcut(modifiers: "⌃⌥", key: "r", keyCode: kVK_ANSI_R)
            ) { wm.perform { _ in nil } },
        ] + workspaceActions
    }

    func action(named name: String) -> Action? {
        actions.first { $0.name == name }
    }
}

enum Hotkeys {
    private static var handlers: [UInt32: () -> Void] = [:]

    static func register(_ actions: [Action]) {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var id = EventHotKeyID()
            GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &id
            )
            Hotkeys.handlers[id.id]?()
            return noErr
        }, 1, &spec, nil, nil)

        for (index, action) in actions.enumerated() {
            guard let shortcut = action.shortcut else { continue }
            let id = UInt32(index + 1)
            handlers[id] = {
                Log.write("action", ["name": action.name, "source": "hotkey"])
                action.run()
            }
            var ref: EventHotKeyRef?
            let status = RegisterEventHotKey(
                UInt32(shortcut.keyCode), shortcut.carbonModifiers,
                EventHotKeyID(signature: OSType(0x504E4553), id: id),
                GetApplicationEventTarget(), 0, &ref
            )
            if status != noErr { Log.write("hotkey.failed", ["name": action.name, "shortcut": shortcut.display, "status": Int(status)]) }
        }
    }
}
