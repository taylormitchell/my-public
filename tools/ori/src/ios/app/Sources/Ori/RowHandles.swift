import SwiftUI

/// Select mode's drag handles (PLC-05): the list gives the gap a handle dropped a row at, and the drop is the placement rule `ori-view` shares with the web and the TUI (`drag-candidates`, `resolveDrop`, `drop`, `flat-drag`, `flat-drop`). A selected row carries its selection. Depth is the depth of the row the drop lands above, so a row dropped between an open folder's header and its first entry goes inside; the lift (`RowLift`) sets any other depth.
@MainActor
enum RowHandles {
    static func move(_ offsets: IndexSet, to destination: Int, in rows: [OriRow], runner: CommandRunner, selection: OriSelection) {
        guard let index = offsets.first, rows.indices.contains(index), rows[index].target != nil else { return }
        let row = rows[index]
        let store = runner.store
        let data = store.rowData()
        let selected = selection.active && selection.ids.contains(row.id) ? Array(selection.ids) : []
        let positions = Dictionary(rows.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        func gap(_ keys: [String]) -> Int { keys.firstIndex { (positions[$0] ?? 0) >= destination } ?? keys.count }
        let plan: RowPlacement?
        var into: DisclosureKey?
        if let flat = store.source.flatDrag(row.page, data: data, key: row.id) {
            let at = gap(flat.keys)
            plan = store.source.flatDrop(row.page, data: data, key: row.id, selected: selected, above: at > 0 ? flat.keys[at - 1] : nil, below: at < flat.keys.count ? flat.keys[at] : nil)
        } else if let found = store.source.dragCandidates(row.page, data: data, key: row.id) {
            let at = gap(found.rows.map(\.key))
            let depth = at < found.rows.count ? found.rows[at].depth : 0
            guard let target = store.source.resolveDrop(found.json, gap: at, depth: depth, page: row.page.path) else { return }
            plan = store.source.dropPlan(row.page, data: data, key: row.id, selected: selected, target: target)
            if let held = target.into, !held.expanded, let entry = found.rows.first(where: { $0.key == held.key }) {
                into = DisclosureKey(hostKind: "directory", hostPath: entry.directoryPath, path: entry.entryPath)
            }
        } else {
            return
        }
        guard let plan, plan.kind != "none" else { return }
        runner.place(plan, failure: "Could not move", expanding: into) {}
    }
}
