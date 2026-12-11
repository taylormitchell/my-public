import ApplicationServices
import AppKit
import PanesCore

@_silgen_name("_AXUIElementGetWindow")
func _AXUIElementGetWindow(_ element: AXUIElement, _ id: UnsafeMutablePointer<CGWindowID>) -> AXError

extension AXUIElement {
    func attribute<T>(_ name: String) -> T? {
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(self, name as CFString, &ref) == .success else { return nil }
        return ref as? T
    }

    func string(_ name: String) -> String? { attribute(name) }

    func bool(_ name: String) -> Bool? { attribute(name) }

    func set(_ name: String, _ value: CFTypeRef) {
        AXUIElementSetAttributeValue(self, name as CFString, value)
    }

    func isSettable(_ name: String) -> Bool {
        var settable: DarwinBoolean = false
        return AXUIElementIsAttributeSettable(self, name as CFString, &settable) == .success && settable.boolValue
    }

    var windowID: WindowID? {
        var id: CGWindowID = 0
        guard _AXUIElementGetWindow(self, &id) == .success, id != 0 else { return nil }
        return Int(id)
    }

    var frame: CGRect? {
        guard let position: AXValue = attribute(kAXPositionAttribute), let size: AXValue = attribute(kAXSizeAttribute) else { return nil }
        var origin = CGPoint.zero
        var extent = CGSize.zero
        AXValueGetValue(position, .cgPoint, &origin)
        AXValueGetValue(size, .cgSize, &extent)
        return CGRect(origin: origin, size: extent)
    }

    func setFrame(_ rect: CGRect) {
        var origin = rect.origin
        var size = rect.size
        guard let position = AXValueCreate(.cgPoint, &origin), let extent = AXValueCreate(.cgSize, &size) else { return }
        set(kAXSizeAttribute, extent)
        set(kAXPositionAttribute, position)
        set(kAXSizeAttribute, extent)
    }

    func setPosition(_ origin: CGPoint) {
        var point = origin
        guard let position = AXValueCreate(.cgPoint, &point) else { return }
        set(kAXPositionAttribute, position)
    }

    func raise() {
        AXUIElementPerformAction(self, kAXRaiseAction as CFString)
    }
}

func isAccessibilityTrusted(prompt: Bool) -> Bool {
    AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": prompt] as CFDictionary)
}

extension Rect {
    init(_ rect: CGRect) {
        self.init(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height)
    }
}

extension CGPoint {
    func isClose(to other: CGPoint, tolerance: CGFloat = 2) -> Bool {
        abs(x - other.x) <= tolerance && abs(y - other.y) <= tolerance
    }
}

extension CGSize {
    func isClose(to other: CGSize, tolerance: CGFloat = 2) -> Bool {
        abs(width - other.width) <= tolerance && abs(height - other.height) <= tolerance
    }
}

extension CGRect {
    init(_ rect: Rect) {
        self.init(x: rect.x, y: rect.y, width: rect.width, height: rect.height)
    }

    func isClose(to other: CGRect, tolerance: CGFloat = 2) -> Bool {
        abs(minX - other.minX) <= tolerance && abs(minY - other.minY) <= tolerance
            && abs(width - other.width) <= tolerance && abs(height - other.height) <= tolerance
    }
}
