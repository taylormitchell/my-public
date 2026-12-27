import SwiftUI

extension View {
    /// A row's context menu with its preview, its swipe actions and the lift (`RowLift`) (CMD-02, PA-02, PA-44). Edit edits a list row in place (`inPlace`) and asks in an alert for a tile. In selection mode a tap selects instead.
    func rowActions(_ row: OriRow, inPlace: Bool = false) -> some View { modifier(RowActionsModifier(row: row, inPlace: inPlace)) }
}

private struct RowActionsModifier: ViewModifier {
    let row: OriRow
    let inPlace: Bool
    @Environment(\.pagePath) private var page
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @EnvironmentObject private var selection: OriSelection
    private let typing = OriTyping.shared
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

    /// The command that edits this row where it is drawn, if one does; a tile has no field to edit in.
    private var editsInPlace: String? {
        guard inPlace else { return nil }
        if case .item = row.kind { return "item.edit" }
        return "item.edit-text"
    }

    private func perform(_ id: String, _ target: CommandTarget) {
        switch id {
        case _ where id == editsInPlace:
            Trace.shared.note("do", "\(id) \(target.item.path)")
            typing.requestEdit(target.id, page: page)
        case "item.edit", "item.rename-file":
            draft = target.renameText
            renaming = true
            if target.renamesTitle { OriComposer.shared.edit(page: target.page.path, key: target.id, path: target.item.path, text: draft, textItem: false, store: store) }
        default: runner.run(id, [target])
        }
    }

    private func rename(_ target: CommandTarget) {
        RowRename.commit(target, text: draft, store: store) { text in
            perform("item.edit", target)
            draft = text
        }
    }
}

extension CommandTarget {
    /// A todo or folder is renamed by its title; anything else by its file name.
    var renamesTitle: Bool { isTodo || kind == .folder }
    var renameText: String { renamesTitle ? item.label : item.name }
}

enum RowRename {
    /// Saves `text` as the row's title or file name, which every editor of it shares. A title shows the new text from the frame the editor closes until the reload shows it (ORI-217); a save that failed calls `reopen` with the text. False when there was nothing to save.
    @MainActor @discardableResult
    static func commit(_ target: CommandTarget, text raw: String, store: OriStore, reopen: @escaping (String) -> Void) -> Bool {
        let composer = OriComposer.shared
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let titled = target.renamesTitle
        guard !text.isEmpty, text != target.renameText, !titled || composer.commit(target.id, text: text) else {
            composer.cancel(target.id)
            return false
        }
        let field = titled ? "title" : "name"
        Task {
            let renamed = await store.predicting(titled ? nil : ["kind": "rename", "path": target.entryPath, "title": text, "field": field], failure: "Could not rename") {
                _ = try await store.api.rename(target.entryPath, to: text, field: field)
            }
            guard titled else { return }
            if renamed { return composer.saved(target.id, page: target.page.path) }
            composer.editFailed(target.id, error: store.banner ?? "Could not rename")
            reopen(text)
        }
        return true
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
