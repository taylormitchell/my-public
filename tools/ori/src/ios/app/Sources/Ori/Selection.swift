import SwiftUI

/// A page's selection (INT-05): iOS edit mode, with the selected rows by id. A tap on a row selects it, and the bottom toolbar acts on all of them. Which rows are selected, and what a tap, Select All, Select section or Select None does to them, is `ori-view`'s selection machine (ORI-176, ORI-196): each change sends it the rows as shown, the state held here and one event.
@MainActor
final class OriSelection: ObservableObject {
    struct State {
        var cursor: String?
        var selected: [String] = []
        var anchor: String?
    }

    /// The page in front, which Select and Select section from a menu or sheet start.
    static weak var shown: OriSelection?

    @Published var editMode: EditMode = .inactive
    @Published private(set) var state = State()
    /// The rows the page shows, as the last draw gave them.
    private(set) var rows: [OriRow] = []
    /// Shows the machine's error, such as `Selection must stay in one host`.
    var report: (String) -> Void = { _ in }

    var active: Bool { editMode == .active }
    var ids: Set<String> { Set(state.selected) }

    func begin(with id: String? = nil, rows: [OriRow]? = nil) {
        state = State()
        editMode = .active
        if let id { send(["kind": "toggle", "id": id], rows: rows) }
    }

    func end() {
        editMode = .inactive
        state = State()
    }

    /// The list's selection: a tap adds or removes a row by the machine's `toggle`, so a row of another host is refused with its error.
    func binding(_ rows: [OriRow]) -> Binding<Set<String>> {
        self.rows = rows
        return Binding(get: { self.ids }, set: { picked in
            let changed = Set(rows.map(\.id)).intersection(picked.symmetricDifference(self.ids))
            for row in rows where changed.contains(row.id) { self.send(["kind": "toggle", "id": row.id]) }
            self.objectWillChange.send()
        })
    }

    func selectAll() {
        if state.cursor == nil { state.cursor = rows.first { $0.target != nil }?.id }
        send(["kind": "select-all"])
    }

    func clear() { send(["kind": "clear"]) }

    /// Select section on a heading: its rows, less the blank texts just before the next one (MOD-09).
    func selectSection(_ heading: String, rows: [OriRow]) { send(["kind": "section", "id": heading], rows: rows) }

    /// Whether Select All would add nothing: the selection is already every row of its host.
    var everything: Bool {
        guard !state.selected.isEmpty else { return false }
        var held = state
        if held.cursor == nil { held.cursor = rows.first { $0.target != nil }?.id }
        return answer(["kind": "select-all"], rows: rows, state: held)?.state.selected == state.selected
    }

    private func send(_ event: [String: Any], rows: [OriRow]? = nil) {
        guard let answer = answer(event, rows: rows ?? self.rows, state: state) else { return }
        state = answer.state
        if let error = answer.error { report(error) }
    }

    private struct Answer {
        let state: State
        let error: String?
    }

    private func answer(_ event: [String: Any], rows: [OriRow], state: State) -> Answer? {
        let lines: [[String: Any]] = rows.map { row in
            var line: [String: Any] = ["id": row.id, "depth": row.depth, "selectable": row.target != nil]
            switch row.kind {
            case .heading(_, let level, _, _): line["heading"] = level
            case .text(let item, _): line["blank"] = (item.rawText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            default: break
            }
            if let target = row.target { line["directory"] = target.hostPath }
            return line
        }
        let held: [String: Any] = ["cursor": state.cursor ?? NSNull(), "selected": state.selected, "anchor": state.anchor ?? NSNull()]
        guard let json = RowSource.select(["lines": lines, "state": held, "event": event]) as? [String: Any], let next = json["state"] as? [String: Any] else { return nil }
        return Answer(state: State(cursor: next["cursor"] as? String, selected: next["selected"] as? [String] ?? [], anchor: next["anchor"] as? String), error: json["error"] as? String)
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
        selection.rows.compactMap(\.target).filter { selection.ids.contains($0.id) }
    }

    func body(content: Content) -> some View {
        content
            .environment(\.editMode, $selection.editMode)
            .navigationBarBackButtonHidden(selection.active)
            .onAppear { selection.report = { store.banner = $0 }; OriSelection.shown = selection }
            .toolbar {
                if selection.active {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(selection.everything ? "Select None" : "Select All") {
                            if selection.everything { selection.clear() } else { selection.selectAll() }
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
            Label((info?.label ?? "").replacingOccurrences(of: "…", with: ""), systemImage: CommandSymbol.name(CommandEntry(id: id, label: info?.label ?? "", hint: nil, current: nil, destructive: nil, slot: nil, icon: info?.icon)))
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
