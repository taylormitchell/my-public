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
                    // PA-59: iOS rows also take Remove by a full trailing swipe whose button names the effect ("Later", "Delete link", "Delete"), red only when it deletes, with Delete as a second button where it differs; the web reaches Remove by key and menu (ORI-210). Reason: swiping a row is the touch platform's convention for taking it out of a list.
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
                    Button("Cancel", role: .cancel) { OriComposer.shared.cancel(target.id) }
                    Button("Rename") { rename(target) }
                }
        } else {
            content.selectionDisabled()
        }
    }

    private func perform(_ id: String, _ target: CommandTarget) {
        switch id {
        case "item.edit", "item.rename-file":
            draft = renameText(target)
            renaming = true
            if renamesTitle(target) { OriComposer.shared.edit(page: target.page.path, key: target.id, path: target.item.path, text: draft, textItem: false, store: store) }
        default: runner.run(id, [target])
        }
    }

    /// A todo or folder is renamed by its title; anything else by its file name.
    private func renameText(_ target: CommandTarget) -> String { renamesTitle(target) ? target.item.label : target.item.name }
    private func renamesTitle(_ target: CommandTarget) -> Bool { target.isTodo || target.kind == .folder }

    /// A title shows the new text from the frame the prompt closes until the reload shows it (ORI-217); a failed rename opens the prompt again.
    private func rename(_ target: CommandTarget) {
        let composer = OriComposer.shared
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let titled = renamesTitle(target)
        guard !text.isEmpty, text != renameText(target), !titled || composer.commit(target.id, text: text) else { return composer.cancel(target.id) }
        let field = titled ? "title" : "name"
        Task {
            let renamed = await store.predicting(titled ? nil : ["kind": "rename", "path": target.entryPath, "title": text, "field": field], failure: "Could not rename") {
                _ = try await store.api.rename(target.entryPath, to: text, field: field)
            }
            guard titled else { return }
            if renamed { return composer.saved(target.id, page: target.page.path) }
            composer.editFailed(target.id, error: store.banner ?? "Could not rename")
            perform("item.edit", target)
            draft = text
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
        KanbanMoveMenu(target: target)
    }
}

struct RowSummaryPreview: View {
    let target: CommandTarget
    let state: TodoState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                if target.isTodo { TodoGlyph(state: state, agent: target.item.agentState, mark: target.item.linkMark) }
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
