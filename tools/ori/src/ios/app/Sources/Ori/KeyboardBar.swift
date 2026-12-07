import SwiftUI
import UIKit

extension View {
    /// The system's keyboard toolbar while `visible`, so the bar belongs to the keyboard and moves with it.
    func keyboardBar<Bar: View>(visible: Bool, @ViewBuilder _ bar: () -> Bar) -> some View {
        toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                if visible { bar() }
            }
        }
    }

    /// A tap on a page's list outside the row being typed in ends editing.
    func dismissesKeyboardOnTapOutside() -> some View { background(WindowHook()) }
}

/// Ends editing in whichever field has focus, as the keyboard bars' Done does.
@MainActor func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

private struct WindowHook: UIViewRepresentable {
    final class Hook: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let window { TapOutside.shared.install(in: window) }
        }
    }

    func makeUIView(context: Context) -> Hook { Hook() }
    func updateUIView(_ view: Hook, context: Context) {}
}

/// The window's tap recognizer: it never cancels the tap, so the row or button under it still gets it. It takes only taps on a list (a page's rows and the space under them, not the palette or a sheet) outside the row that holds the focused field, whose type menu takes taps too.
private final class TapOutside: NSObject, UIGestureRecognizerDelegate {
    static let shared = TapOutside()

    func install(in window: UIWindow) {
        guard !(window.gestureRecognizers ?? []).contains(where: { $0.delegate === self }) else { return }
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        window.addGestureRecognizer(tap)
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) { tap.view?.endEditing(true) }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let window = recognizer.view as? UIWindow, window.rootViewController?.presentedViewController == nil, let view = touch.view else { return false }
        let chain = sequence(first: view, next: { $0.superview })
        guard chain.contains(where: { $0 is UICollectionView }), !chain.contains(where: { $0 is UITextInput }) else { return false }
        return chain.first(where: { $0 is UICollectionViewCell }).map { !$0.holdsFirstResponder } ?? true
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}

private extension UIView {
    var holdsFirstResponder: Bool { isFirstResponder || subviews.contains { $0.holdsFirstResponder } }
}
