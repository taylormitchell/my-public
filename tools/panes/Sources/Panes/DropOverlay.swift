import AppKit
import PanesCore

final class DropOverlay {
    private lazy var panel: NSPanel = {
        let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.level = .floating
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        let view = NSView()
        view.wantsLayer = true
        view.layer?.cornerRadius = 10
        view.layer?.borderWidth = 3
        panel.contentView = view
        return panel
    }()

    func show(_ rect: Rect?) {
        guard let rect else { return hide() }
        let accent = NSColor.controlAccentColor
        panel.contentView?.layer?.backgroundColor = accent.withAlphaComponent(0.22).cgColor
        panel.contentView?.layer?.borderColor = accent.cgColor
        let height = NSScreen.screens[0].frame.height
        let frame = CGRect(x: rect.x + 4, y: height - rect.maxY + 4, width: max(rect.width - 8, 0), height: max(rect.height - 8, 0))
        if panel.frame != frame { panel.setFrame(frame, display: true) }
        if !panel.isVisible { panel.orderFrontRegardless() }
    }

    func hide() {
        if panel.isVisible { panel.orderOut(nil) }
    }
}
