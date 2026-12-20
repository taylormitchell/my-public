import SwiftUI

extension View {
    /// Puts the centre of a glyph or control on the centre of the first line of the text beside it, however far the text wraps; the row's `HStack` aligns on `.firstTextBaseline`.
    func onFirstLine() -> some View { modifier(FirstLine()) }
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
