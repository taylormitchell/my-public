import SwiftUI

/// More…: what the row's menu does not list, in the sections `ori-view` gives it, searchable (CMD-02, ORI-67), with current values as hints. Delete stays last.
struct OriCommandSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @State private var query = ""
    @State private var target: CommandTarget?
    @State private var sheet: PhoneCommands?
    @State private var unlisted: [CommandEntry] = []

    private var runner: CommandRunner { CommandRunner(store: store, nav: nav, presenter: presenter) }

    var body: some View {
        NavigationStack {
            List {
                if let target, let sheet {
                    let targets = [target]
                    ForEach(Array(sheet.more.enumerated()), id: \.offset) { _, section in
                        let entries = section.actions.filter { matches($0) }
                        if !entries.isEmpty {
                            Section(section.title ?? "") {
                                ForEach(entries, id: \.key) { entry in row(entry, targets) }
                            }
                        }
                    }
                    let found = unlisted.filter { !query.isEmpty && matches($0) }
                    if !found.isEmpty {
                        Section { ForEach(found, id: \.key) { entry in row(entry, targets) } }
                    }
                    let last = (sheet.rows + sheet.pinned).filter { $0.destructive == true && matches($0) }
                    if !last.isEmpty {
                        Section {
                            ForEach(last, id: \.key) { entry in
                                Button(role: .destructive) { run(entry, targets) } label: { Label(entry.label, systemImage: CommandSymbol.name(entry)) }
                            }
                        }
                    }
                }
            }
            .navigationTitle(target?.label ?? "More")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Commands")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { presenter.sheet = nil } }
            }
            .task {
                target = findTarget()
                let answer = target.flatMap { runner.commands([$0]) }
                sheet = answer?.phone
                unlisted = (answer?.unlisted ?? []).compactMap { id in
                    answer?.info(id).flatMap { $0.available ? CommandEntry(id: id, label: $0.label, hint: $0.hint, current: nil, destructive: nil, slot: nil, icon: $0.icon) : nil }
                }
            }
        }
    }

    private func matches(_ entry: CommandEntry) -> Bool {
        entry.id != nil && (query.isEmpty || shown(entry).localizedCaseInsensitiveContains(query))
    }

    /// A plugin command in a submenu shows the path of the submenu before its label.
    private func shown(_ entry: CommandEntry) -> String {
        guard let family = entry.family, let id = entry.id, store.pluginCommands[id] != nil else { return entry.label }
        return family
    }

    @ViewBuilder private func row(_ entry: CommandEntry, _ targets: [CommandTarget]) -> some View {
        if entry.id == "todo.status" {
            StatusPicker(entry: entry, targets: targets, runner: runner, showsHint: false)
        } else {
            Button { run(entry, targets) } label: {
                LabeledContent {
                    if let hint = entry.hint, !hint.isEmpty { Text(hint).foregroundStyle(.secondary).lineLimit(1) }
                } label: {
                    Label { Text(shown(entry)) } icon: { Image(systemName: CommandSymbol.name(entry)).foregroundStyle(Color.accentColor) }
                }
            }
            .foregroundStyle(.primary)
        }
    }

    private func run(_ entry: CommandEntry, _ targets: [CommandTarget]) {
        guard let id = entry.id else { return }
        let dismissing = presenter.sheet
        if let target = targets.first, target.id.hasPrefix("header:") {
            PageCommands(path: target.entryPath, store: store, nav: nav, presenter: presenter).perform(id, target)
        } else {
            runner.run(id, targets)
        }
        if presenter.sheet.map({ $0.id == dismissing?.id }) ?? true { presenter.sheet = nil }
    }

    /// The row for the item, from the listing it was opened from: its folder's, then any other loaded.
    private func findTarget() -> CommandTarget? {
        guard let path = paths.first else { return nil }
        if path.hasPrefix("header:") { return store.pageTarget(String(path.dropFirst("header:".count))) }
        let parent = (path as NSString).deletingLastPathComponent
        for host in [parent] + store.listings.keys.filter({ $0 != parent }) where store.listings[host] != nil {
            if let row = store.rows(host).first(where: { $0.target?.entryPath == path }) { return row.target }
        }
        return nil
    }
}
