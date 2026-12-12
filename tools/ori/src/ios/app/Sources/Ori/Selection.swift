import SwiftUI

/// A page's selection (INT-05): iOS edit mode, with the selected rows by id. A tap on a row selects it, and the bottom toolbar acts on all of them.
@MainActor
final class OriSelection: ObservableObject {
    @Published var editMode: EditMode = .inactive
    @Published var ids: Set<String> = []

    var active: Bool { editMode == .active }

    func begin(with id: String? = nil) {
        ids = id.map { [$0] } ?? []
        editMode = .active
    }

    func end() {
        editMode = .inactive
        ids = []
    }
}

extension View {
    /// Selection mode for a page's list: the edit mode, the `N Selected` caption's partner buttons, and the bottom toolbar.
    func selectionChrome(_ selection: OriSelection, page: String) -> some View {
        modifier(SelectionChrome(selection: selection, page: page))
    }
}

private struct SelectionChrome: ViewModifier {
    @ObservedObject var selection: OriSelection
    let page: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter

    private var runner: CommandRunner { CommandRunner(store: store, nav: nav, presenter: presenter) }

    /// The selected rows in page order.
    private var targets: [CommandTarget] {
        selectable.filter { selection.ids.contains($0.id) }
    }

    private var selectable: [CommandTarget] {
        store.rows(page).compactMap(\.target)
    }

    func body(content: Content) -> some View {
        content
            .environment(\.editMode, $selection.editMode)
            .navigationBarBackButtonHidden(selection.active)
            .toolbar {
                if selection.active {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(selection.ids.count == selectable.count ? "Select None" : "Select All") {
                            selection.ids = selection.ids.count == selectable.count ? [] : Set(selectable.map(\.id))
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { selection.end() }.fontWeight(.semibold) }
                    ToolbarItemGroup(placement: .bottomBar) {
                        let answer = runner.commands(targets, selection: !targets.isEmpty)
                        action("item.complete", answer)
                        action("todo.schedule.set", answer)
                        action("item.move-to", answer)
                        action("item.copy", answer)
                        Spacer()
                        action("item.remove", answer)
                        Menu {
                            SelectionMenuItems(sheet: answer?.phone, targets: targets, runner: runner) { selection.end() }
                        } label: {
                            Label("More", systemImage: "ellipsis")
                        }
                        .disabled(targets.isEmpty)
                    }
                }
            }
    }

    private func action(_ id: String, _ answer: RowCommands?) -> some View {
        let targets = targets
        let info = answer?.info(id)
        return Button(role: id == "item.remove" && info?.destructive != false ? .destructive : nil) {
            runner.run(id, targets) {}
            selection.end()
        } label: {
            Label((info?.label ?? "").replacingOccurrences(of: "…", with: ""), systemImage: CommandSymbol.name(CommandEntry(id: id, label: info?.label ?? "", hint: nil, current: nil, destructive: nil, slot: nil)))
        }
        .disabled(targets.isEmpty || !(info?.available ?? false))
    }
}

/// The selection toolbar's More: the phone sheet of the selection (the date tiles, Set Status, Move) and what More would list, as sections.
struct SelectionMenuItems: View {
    let sheet: PhoneCommands?
    let targets: [CommandTarget]
    let runner: CommandRunner
    let finish: () -> Void

    var body: some View {
        if let sheet {
            let perform: (String) -> Void = { runner.run($0, targets); finish() }
            CommandMenuItems(sheet: sheet, targets: targets, runner: runner, perform: perform)
            ForEach(Array(sheet.more.enumerated()), id: \.offset) { _, section in
                Section {
                    ForEach(section.actions.filter { $0.id != nil }, id: \.key) { CommandButton(entry: $0, perform: perform) }
                }
            }
        }
    }
}
