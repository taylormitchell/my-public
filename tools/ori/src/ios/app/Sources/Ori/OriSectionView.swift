import SwiftUI

extension OriNav {
    /// Zoom In (VW-05): opens a heading as its own page, showing only its section.
    func zoom(_ heading: OriItem, in page: String) { path.append(OriRoute.section(page: page, heading: heading.path)) }
}

/// A zoomed section (VW-05): the heading is the title, its interval is the page, and `+` adds under it. Zoom Out returns to the folder.
struct OriSectionView: View {
    let page: String
    let heading: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @ObservedObject private var composer = OriComposer.shared
    @EnvironmentObject private var presenter: OriPresenter
    @StateObject private var selection = OriSelection()
    @StateObject private var lift = RowLift()

    var body: some View {
        let listing = store.listings[page]
        let title = listing?.byPath[heading]?.headingText ?? (heading as NSString).lastPathComponent
        let level = listing?.byPath[heading]?.headingLevel
        let rows = level.map { store.rows(page, zoom: (heading, $0), logged: true) }
        List(selection: selection.binding(rows ?? [])) {
            if let rows {
                ForEach(rows, id: \.drawn) { row in
                    OriRowView(row: row, page: page)
                        .moveDisabled(row.target == nil)
                        .tag(row.id)
                }
                .onMove(perform: selection.active ? { RowHandles.move($0, to: $1, in: rows, runner: CommandRunner(store: store, nav: nav, presenter: presenter), selection: selection) } : nil)
                if rows.isEmpty, composer.page != page {
                    Text("Nothing in this section").foregroundStyle(.secondary).listRowSeparator(.hidden)
                }
            }
        }
        .rowLift(lift, runner: CommandRunner(store: store, nav: nav, presenter: presenter))
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 36)
        .inlineTitle(title, caption: stops.map { store.label(of: $0) }.joined(separator: " › "), menuEnabled: true) {
            ForEach(stops, id: \.self) { stop in
                Button { nav.openPage(stop) } label: { Label(store.label(of: stop), systemImage: stop.isEmpty ? "externaldrive" : "folder") }
            }
        }
        .toolbar {
            if !selection.active {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    HistoryMenuItems()
                    Button { composer.start(.text, in: DraftPlacement(page: page, relativeTo: heading), store: store) } label: { Label("Add to Section", systemImage: "plus") }
                    Button { if !nav.path.isEmpty { nav.path.removeLast() } } label: { Label("Zoom Out", systemImage: "arrow.down.right.and.arrow.up.left") }
                } label: { Label("More", systemImage: "ellipsis") }
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Spacer()
                NewItemButton()
            }
            }
        }
        .toolbar(composer.page == page ? .hidden : .visible, for: .bottomBar)
        .linkChooser()
        .composerBar(page: page)
        .textEditAlert()
        .selectionChrome(selection, page: page)
        .environmentObject(selection)
        .syncRefreshable { await store.refresh() }
        .task { await store.open(page) }
        .onAppear { store.show(page) }
        .onDisappear { store.hide(page) }
        .banner()
        .environment(\.pagePath, page)
        .environment(\.draftPlacement, DraftPlacement(page: page, relativeTo: heading))
    }

    /// Up goes to the folder the heading is in, and its ancestors (NAV-04).
    private var stops: [String] {
        let parts = page.split(separator: "/").map(String.init)
        return [""] + parts.indices.map { parts[...$0].joined(separator: "/") }
    }
}
