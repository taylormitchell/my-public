import UIKit

/// Notes where each touch landed, so a tap that did nothing leaves a trace too: a `tap` line with nothing after it. Coordinates only; the keyboard is a window of its own and is left out.
@MainActor
final class Taps {
    static let shared = Taps()

    func start() {
        NotificationCenter.default.addObserver(forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main) { notification in
            MainActor.assumeIsolated {
                guard let window = notification.object as? UIWindow, type(of: window) == UIWindow.self, window.gestureRecognizers?.contains(where: { $0 is Watcher }) != true else { return }
                window.addGestureRecognizer(Watcher())
                Trace.shared.note("app", "screen \(Int(window.bounds.width))x\(Int(window.bounds.height))")
            }
        }
    }

    /// Sees touches and never recognises, delays or cancels any.
    private final class Watcher: UIGestureRecognizer {
        private var began: (at: Date, point: CGPoint)?

        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            if began == nil, let touch = touches.first { began = (Date(), touch.location(in: view)) }
        }

        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches) }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches) }

        override func reset() { began = nil }

        private func finish(_ touches: Set<UITouch>) {
            if let began, let point = touches.first?.location(in: view) {
                let held = Date().timeIntervalSince(began.at)
                let moved = hypot(point.x - began.point.x, point.y - began.point.y) > 12
                let from = "\(Int(began.point.x)),\(Int(began.point.y))"
                Trace.shared.note("tap", moved ? "drag \(from) to \(Int(point.x)),\(Int(point.y))" : held >= 0.4 ? "hold \(from) for \(Trace.span(Int(held * 1000)))" : "tap \(from)")
            }
            state = .failed
        }
    }
}
