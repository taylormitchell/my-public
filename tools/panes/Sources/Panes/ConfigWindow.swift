import AppKit
import SwiftUI

final class ConfigWindowController {
    private let wm: WindowManager
    private var window: NSWindow?

    init(wm: WindowManager) {
        self.wm = wm
    }

    func show() {
        wm.refresh()
        let window = window ?? makeWindow()
        self.window = window
        if !window.isVisible { center(window, on: currentScreen()) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func makeWindow() -> NSWindow {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 960, height: 600),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Panes"
        window.level = .floating
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 720, height: 440)
        window.contentView = NSHostingView(rootView: ConfigView(wm: wm))
        return window
    }

    private func currentScreen() -> NSScreen {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
    }

    private func center(_ window: NSWindow, on screen: NSScreen) {
        let area = screen.visibleFrame
        let size = window.frame.size
        window.setFrameOrigin(NSPoint(x: area.midX - size.width / 2, y: area.midY - size.height / 2))
    }
}
