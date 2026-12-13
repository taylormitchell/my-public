import SwiftUI
import OriEngine

/// Markdown read in place, as a comment's body and a decision's context and prose show it (FIL-10): its text with inline
/// marks, and its tables as the Rust core's `markdownBlocks` finds them on every client, a wide one scrolling sideways.
struct MarkdownBody: View {
    let blocks: [MarkdownBlock]

    init(_ text: String) { blocks = markdownBlocks(text: text) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                if block.header.isEmpty {
                    Text(Self.inline(block.text.trimmingCharacters(in: .whitespacesAndNewlines))).fixedSize(horizontal: false, vertical: true)
                } else {
                    MarkdownTable(block: block)
                }
            }
        }
        .textSelection(.enabled)
    }

    static func inline(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }

    /// The file page's Markdown as HTML: `marked` renders the text and the core's tables are drawn from their cells.
    static func blocksJSON(_ text: String) -> String {
        let blocks = markdownBlocks(text: text).map { ["text": $0.text, "align": $0.align, "header": $0.header, "rows": $0.rows] as [String: Any] }
        return (try? JSONSerialization.data(withJSONObject: blocks)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }
}

private struct MarkdownTable: View {
    let block: MarkdownBlock

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    ForEach(Array(block.header.enumerated()), id: \.offset) { column, text in
                        cell(text, column: column, fill: Color(.tertiarySystemFill)).fontWeight(.semibold)
                    }
                }
                ForEach(Array(block.rows.enumerated()), id: \.offset) { index, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { column, text in
                            cell(text, column: column, fill: index % 2 == 1 ? Color(.quaternarySystemFill) : .clear)
                        }
                    }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color(.separator)))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .font(.subheadline)
    }

    private func cell(_ text: String, column: Int, fill: Color) -> some View {
        let align: Alignment = switch block.align[column] { case "right": .trailing; case "center": .center; default: .leading }
        return Capped(width: 260) {
            Text(MarkdownBody.inline(text)).multilineTextAlignment(align == .trailing ? .trailing : align == .center ? .center : .leading)
        }
        .padding(.horizontal, 10).padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: align)
        .background(fill)
        .overlay(alignment: .leading) { if column > 0 { Rectangle().fill(Color(.separator)).frame(width: 0.5) } }
    }
}

/// Lays its one subview out at most `width` wide, so a long cell wraps where a horizontal scroll view would let it run on.
private struct Capped: Layout {
    let width: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(ProposedViewSize(width: min(proposal.width ?? width, width), height: nil)) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}
