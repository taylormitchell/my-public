import SwiftUI

extension View {
    /// The system's keyboard toolbar while `visible`, so the bar belongs to the keyboard and moves with it.
    func keyboardBar<Bar: View>(visible: Bool, @ViewBuilder _ bar: () -> Bar) -> some View {
        toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                if visible { bar() }
            }
        }
    }
}
