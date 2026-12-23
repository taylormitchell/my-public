import SwiftUI
import UIKit

/// A menu that the page's updates leave alone. SwiftUI replaces an open menu, scrolling it back to the top, whenever the views around it update, even when nothing in it changed. So the menu is hosted on its own and given new content only when `value`, everything it draws, changes. The host has none of the page's environment: `menu` draws from `value` alone, and its actions look up what they act on when they run.
struct SteadyMenu<Value: Equatable, Content: View>: UIViewControllerRepresentable {
    let value: Value
    @ViewBuilder let menu: (Value) -> Content

    final class Coordinator {
        var value: Value
        init(_ value: Value) { self.value = value }
    }

    func makeCoordinator() -> Coordinator { Coordinator(value) }

    func makeUIViewController(context: Context) -> UIHostingController<Content> {
        let host = UIHostingController(rootView: menu(value))
        host.sizingOptions = .intrinsicContentSize
        host.view.backgroundColor = .clear
        return host
    }

    func updateUIViewController(_ host: UIHostingController<Content>, context: Context) {
        guard context.coordinator.value != value else { return }
        context.coordinator.value = value
        host.rootView = menu(value)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiViewController host: UIHostingController<Content>, context: Context) -> CGSize? {
        host.sizeThatFits(in: UIView.layoutFittingCompressedSize)
    }
}
