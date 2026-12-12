import SwiftUI

extension View {
    /// A row's context menu with its preview, its swipe actions, the lift (`RowLift`) and the rename prompt (CMD-02, PA-02, PA-44). In selection mode a tap selects instead.
    func rowActions(_ row: OriRow) -> some View { modifier(RowActionsModifier(row: row)) }
}

private struct RowActionsModifier: ViewModifier {
    let row: OriRow
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @EnvironmentObject private var selection: OriSelection
    @Environment(\.rowLift) private var lift
    @State private var renaming = false
    @State private var draft = ""

    private var runner: CommandRunner { CommandRunner(store: store, nav: nav, presenter: presenter) }

    @ViewBuilder func body(content: Content) -> some View {
        if let target = row.target {
            let targets = [target]
            content.allowsHitTesting(!selection.active)
                .contextMenu {
                    RowMenuItems(target: target, runner: runner) { perform($0, target) }
                } preview: {
                    RowSummaryPreview(target: target, state: store.state(of: target.item))
                }
                .swipeActions(edge: .trailing) {
                    // PA-59: the full swipe is Remove, named by its effect and red only when it deletes; Delete sits beside it where it differs.
                    let remove = target.remove
                    Button(role: remove?.deletes == false ? nil : .destructive) { runner.run("item.remove", targets) } label: { Label(remove?.short ?? "Delete", systemImage: remove?.deletes == false ? "minus.circle" : "trash") }.tint(remove?.deletes == false ? .teal : nil)
                    if remove?.differs == true {
                        Button(role: .destructive) { runner.run("item.delete", targets) } label: { Label("Delete", systemImage: "trash") }
                    }
                    Button { runner.run("item.move-to", targets) } label: { Label("Move", systemImage: "folder") }.tint(.indigo)
                    if target.isTodo {
                        Button { runner.run("todo.schedule.set", targets) } label: { Label("Schedule", systemImage: "calendar") }.tint(.orange)
                    }
                }
                .swipeActions(edge: .leading) {
                    if target.isTodo {
                        Button { runner.run("todo.schedule.today", targets) } label: { Label("Today", systemImage: "sun.max.fill") }.tint(.yellow)
                    }
                }
                .lifts(row, selection.active ? nil : lift)
                .alert("Rename", isPresented: $renaming) {
                    TextField("Name", text: $draft)
                    Button("Cancel", role: .cancel) {}
                    Button("Rename") { rename(target) }
                }
        } else {
            content.selectionDisabled()
        }
    }

    private func perform(_ id: String, _ target: CommandTarget) {
        switch id {
        case "selection.row": selection.begin(with: target.id)
        case "selection.section":
            selection.begin()
            selection.ids = Set(runner.section(target))
        case "item.edit", "item.rename-file":
            draft = renameText(target)
            renaming = true
        default: runner.run(id, [target])
        }
    }

    /// A todo or folder is renamed by its title (PRE-03); anything else by its file name.
    private func renameText(_ target: CommandTarget) -> String { renamesTitle(target) ? target.item.label : target.item.name }
    private func renamesTitle(_ target: CommandTarget) -> Bool { target.isTodo || target.kind == .folder }

    private func rename(_ target: CommandTarget) {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text != renameText(target) else { return }
        let field = renamesTitle(target) ? "title" : "name"
        Task {
            _ = await store.predicting(["kind": "rename", "path": target.entryPath, "title": text, "field": field], failure: "Could not rename") {
                _ = try await store.api.rename(target.entryPath, to: text, field: field)
            }
        }
    }
}

/// A row's long-press menu: the phone sheet `ori-view` composes for the row (PA-02), with More… opening the rest.
struct RowMenuItems: View {
    let target: CommandTarget
    let runner: CommandRunner
    let perform: (String) -> Void
    @EnvironmentObject private var presenter: OriPresenter

    var body: some View {
        if let sheet = runner.commands([target])?.phone {
            CommandMenuItems(sheet: sheet, targets: [target], runner: runner, perform: perform) { presenter.sheet = .commands(paths: [target.entryPath]) }
        }
    }
}

struct RowSummaryPreview: View {
    let target: CommandTarget
    let state: TodoState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                if target.isTodo { TodoGlyph(state: state, agent: target.item.agentState) }
                Text(target.label).font(target.kind == .heading ? .title3.bold() : .headline)
            }
            if target.kind != .heading {
                ForEach(Array(target.item.summary.enumerated()), id: \.offset) { _, line in
                    Label(line.text, systemImage: line.symbol).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
        .padding(16)
        .frame(width: 340, alignment: .leading)
    }
}
