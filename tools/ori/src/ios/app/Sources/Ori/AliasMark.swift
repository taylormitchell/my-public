import SwiftUI

extension View {
    /// The alias mark (ORI-236) at a glyph's lower-left corner, knocked out of the glyph so it never touches its stroke: Finder's alias arrow for a symlink, a magnifier for a query result. `kind` is the item node's `alias` variant; `lift` raises it from the glyph's bottom edge.
    func aliasMarked(_ kind: String?, lift: CGFloat = 0) -> some View { modifier(AliasMarked(kind: kind, lift: lift)) }

    /// The mark of a text row, which has no glyph: it hangs in the margin before the row's first character.
    func aliasHanging(_ kind: String?) -> some View {
        overlay(alignment: .topLeading) { if let kind { AliasStroke(kind: kind, width: 1.6).offset(x: -15, y: 7) } }
    }
}

private struct AliasShape: Shape {
    let kind: String

    func path(in rect: CGRect) -> Path {
        let s = rect.width / 10
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        if kind == "symlink" {
            path.move(to: at(2.6, 7.4))
            path.addLine(to: at(7.4, 2.6))
            path.move(to: at(3.9, 2.6))
            path.addLine(to: at(7.4, 2.6))
            path.addLine(to: at(7.4, 6.1))
        } else {
            path.addEllipse(in: CGRect(x: rect.minX + 1.6 * s, y: rect.minY + 1.6 * s, width: 5.4 * s, height: 5.4 * s))
            path.move(to: at(6.4, 6.4))
            path.addLine(to: at(8.7, 8.7))
        }
        return path
    }
}

private struct AliasStroke: View {
    let kind: String
    let width: CGFloat

    var body: some View {
        AliasShape(kind: kind)
            .stroke(style: StrokeStyle(lineWidth: width * 1.1, lineCap: .round, lineJoin: .round))
            .frame(width: 11, height: 11)
    }
}

private struct AliasMarked: ViewModifier {
    let kind: String?
    let lift: CGFloat

    @ViewBuilder func body(content: Content) -> some View {
        if let kind {
            content
                .mask { Rectangle().overlay(alignment: .bottomLeading) { AliasStroke(kind: kind, width: 3.8).blendMode(.destinationOut).padding(.bottom, lift) }.compositingGroup() }
                .overlay(alignment: .bottomLeading) { AliasStroke(kind: kind, width: 1.6).foregroundStyle(.secondary).padding(.bottom, lift) }
        } else {
            content
        }
    }
}
