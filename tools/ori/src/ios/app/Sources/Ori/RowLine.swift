import SwiftUI

extension View {
    /// Puts the centre of a glyph or control on the centre of the first line of the text beside it, however far the text wraps; the row's `HStack` aligns on `.firstTextBaseline`.
    func onFirstLine() -> some View { modifier(FirstLine()) }

    /// Gives a multi-line `TextField` the first baseline its text will have while it is empty, when SwiftUI reports about 0 and an `HStack` aligned on `.firstTextBaseline` would drop the field by a line. `style` is the field's font.
    func emptyFieldBaseline(_ style: UIFont.TextStyle = .body) -> some View { modifier(EmptyFieldBaseline(style: style)) }
}

private struct EmptyFieldBaseline: ViewModifier {
    let style: UIFont.TextStyle
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.displayScale) private var scale

    func body(content: Content) -> some View {
        _ = size
        // SwiftUI rounds a line's ascender up to a whole pixel, so the first character moves nothing.
        let ascender = (UIFont.preferredFont(forTextStyle: style).ascender * scale).rounded(.up) / scale
        return content.alignmentGuide(.firstTextBaseline) { $0[.firstTextBaseline] < ascender / 2 ? ascender : $0[.firstTextBaseline] }
    }
}

private struct FirstLine: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size

    func body(content: Content) -> some View {
        _ = size
        let font = UIFont.preferredFont(forTextStyle: .body)
        return content.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + (font.ascender + font.descender) / 2 }
    }
}

enum TextHit {
    /// The caret position a tap at `point` means in `text` drawn as body text `width` wide, as a `String` index.
    static func caret(_ text: String, at point: CGPoint, width: CGFloat) -> String.Index {
        guard width > 0, !text.isEmpty else { return text.endIndex }
        let storage = NSTextStorage(string: text, attributes: [.font: UIFont.preferredFont(forTextStyle: .body)])
        let layout = NSLayoutManager()
        let container = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        var fraction: CGFloat = 0
        let character = layout.characterIndex(for: point, in: container, fractionOfDistanceBetweenInsertionPoints: &fraction)
        let offset = min(character + (fraction > 0.5 ? 1 : 0), text.utf16.count)
        return String.Index(utf16Offset: offset, in: text)
    }
}
