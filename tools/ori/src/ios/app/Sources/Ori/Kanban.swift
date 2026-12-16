import SwiftUI

/// A Kanban column (LAY-26): the row of its heading, or nil for the entries before the first heading, and the cards under it.
struct KanbanColumn: Identifiable {
    let head: OriRow?
    var cards: [OriRow] = []

    var id: String { head?.id ?? "kanban-lead" }

    /// The heading's text, which names the column in Move to column….
    var title: String? {
        guard case .heading(let item, _, _, _)? = head?.kind else { return nil }
        return item.headingText
    }
}

/// The page's rows as its columns, left to right in the page's order, as the web builds them (`kanban.ts`): a heading, group or filtered row
/// at the top level heads a column, and the rows up to the next head are its cards.
func kanbanColumns(_ rows: [OriRow]) -> [KanbanColumn] {
    var columns: [KanbanColumn] = []
    for row in rows {
        if row.depth == 0, row.headsKanbanColumn { columns.append(KanbanColumn(head: row)) }
        else if columns.isEmpty { columns.append(KanbanColumn(head: nil, cards: [row])) }
        else { columns[columns.count - 1].cards.append(row) }
    }
    return columns
}

private extension OriRow {
    var headsKanbanColumn: Bool {
        switch kind {
        case .heading, .group, .filtered: true
        default: false
        }
    }

    /// An entry a column's count includes (LAY-25): not a draft.
    var isKanbanEntry: Bool {
        switch kind {
        case .item, .text: true
        default: false
        }
    }
}

/// Kanban (LAY-25, LAY-26): the page's columns side by side, each about most of the screen wide, scrolling sideways and snapping to a
/// column's edge, as the web phone does.
struct OriKanbanView: View {
    let path: String
    @EnvironmentObject private var store: OriStore

    var body: some View {
        let columns = kanbanColumns(store.rows(path))
        GeometryReader { geometry in
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(columns) { column in
                        KanbanColumnView(column: column)
                            .containerRelativeFrame(.horizontal) { length, _ in min(length * 0.82, 300) }
                    }
                }
                .scrollTargetLayout()
                .padding(.horizontal, 16)
                .padding(.top, geometry.safeAreaInsets.top + 8)
                .padding(.bottom, geometry.safeAreaInsets.bottom + 8)
                .frame(maxHeight: .infinity, alignment: .top)
            }
            .scrollTargetBehavior(.viewAligned)
            .background(Color(.systemBackground))
            .ignoresSafeArea(.container)
        }
        .syncRefreshable { await store.refresh() }
        .accessibilityIdentifier("kanban")
    }
}

/// One column: its heading with the count of cards it holds, then the cards in the page's order, each drawn as a Cards cell.
private struct KanbanColumnView: View {
    let column: KanbanColumn
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                if let head = column.head { heading(head) }
                ForEach(column.cards) { card($0) }
            }
            .padding(8)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color(.systemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder private func heading(_ row: OriRow) -> some View {
        switch row.kind {
        case .heading(let item, _, _, _):
            HStack(spacing: 6) {
                Text(item.headingText).font(.headline).lineLimit(2)
                Text("\(column.cards.filter(\.isKanbanEntry).count)").font(.subheadline).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 6)
            .padding(.top, 4)
            .contentShape(Rectangle())
            .rowActions(row)
        case .group:
            if let node = row.node { GroupHeader(node: node, press: { RowPress(store: store, nav: nav).run(node.action) }).rowActions(row) }
        case .filtered:
            if let node = row.node {
                Button { RowPress(store: store, nav: nav).run(node.action) } label: {
                    HStack {
                        Text("\(node.count ?? 0) filtered").foregroundStyle(.secondary)
                        Spacer()
                        Text(node.revealed ? "Hide" : "Show").foregroundStyle(.tint)
                    }
                    .font(.subheadline)
                    .padding(.horizontal, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        default: EmptyView()
        }
    }

    @ViewBuilder private func card(_ row: OriRow) -> some View {
        switch row.kind {
        case .item, .text: CardTile(row: row, board: true).rowActions(row)
        case .draft: if let node = row.node { DraftRowView(row: row, node: node) }
        default: EmptyView()
        }
    }
}

/// Kanban's Move to column… (LAY-27): a card on a folder's board moves to the end of the section of the column picked, by the move call
/// a move makes. It is offered on a Kanban board of a folder, for a card, and lists the columns that have a heading.
struct KanbanMoveMenu: View {
    let target: CommandTarget
    @EnvironmentObject private var store: OriStore

    var body: some View {
        let page = target.page.path
        if OriViewOptions.shared.layout == .kanban, target.kind != .heading, store.listings[page]?.directory.hasQuery == false {
            let columns = kanbanColumns(store.rows(page))
            if columns.contains(where: { $0.title != nil }) {
                Menu {
                    ForEach(columns) { column in
                        if let title = column.title { Button(title) { move(to: column) } }
                    }
                } label: { Label("Move to column…", systemImage: "rectangle.split.3x1") }
            }
        }
    }

    /// The card lands below the column's last entry, which puts it at the end of the heading's section; a card already last does not move.
    private func move(to column: KanbanColumn) {
        let page = target.page.path
        guard let anchor = column.cards.compactMap({ $0.target?.entryPath }).last ?? column.head?.target?.entryPath, anchor != target.entryPath else { return }
        Task {
            _ = await store.predicting(["kind": "move", "paths": [target.entryPath], "parentPath": page, "relativeTo": anchor, "position": "below"], failure: "Could not move") {
                try await store.api.move([target.entryPath], to: page, relativeTo: anchor, position: .below)
            }
        }
    }
}
