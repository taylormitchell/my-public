import PanesCore
import SwiftUI

struct CommandOption {
    let title: String
    var subtitle: String?
    var key: String?
    var current = false
    var keepsOpen = false
    var alsoSearch: String?
    let run: () -> Void
}

func commandRank(query: String, title: String) -> Int? {
    let query = query.lowercased()
    let title = title.lowercased()
    if query.isEmpty || title.hasPrefix(query) { return 0 }
    if (" " + title).contains(" " + query) { return 1 }
    var rest = title[...]
    for character in query {
        guard let found = rest.firstIndex(of: character) else { return nil }
        rest = rest[rest.index(after: found)...]
    }
    return 2
}

extension PaneMode {
    var commandOptions: [CommandOption] {
        let model = wm.model
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        let workspaces = model.workspaces.enumerated().map { index, workspace in
            CommandOption(title: workspace.name, subtitle: "Workspace \(index + 1)", current: workspace.id == model.current, alsoSearch: "Workspace \(index + 1)") {
                self.switchTo(workspace.id)
            }
        }
        let scriptOptions = scripts.map { script in
            CommandOption(title: script.name, subtitle: script.description ?? "Command", keepsOpen: script.input != nil) {
                if script.input == nil {
                    self.commands.run(script, input: nil)
                } else {
                    self.inputFor = script
                    self.query = ""
                }
            }
        }
        let actions = [
            CommandOption(title: "Split right", key: "|") { self.split(.horizontal) },
            CommandOption(title: "Split down", key: "-") { self.split(.vertical) },
            CommandOption(title: "Close pane", key: "x") { self.closePane() },
            CommandOption(title: model.zoomedPane == nil ? "Zoom pane" : "Unzoom pane", key: "z") { self.toggleZoom() },
            CommandOption(title: "New workspace", key: "n") { self.newWorkspace() },
            CommandOption(title: "Rename workspace", key: "r") {
                if !self.barOpen { self.toggleBar() }
                self.beginRename(model.current)
            },
            CommandOption(title: "Close workspace") { self.deleteWorkspace(model.current) },
            CommandOption(title: "Workspaces", key: "w") { self.toggleBar() },
            CommandOption(title: "Help", key: "?") { self.toggleHelp() },
        ]
        let matches = (workspaces + scriptOptions + actions).enumerated().compactMap { index, option in
            ([option.title] + [option.alsoSearch].compactMap { $0 }).compactMap { commandRank(query: trimmed, title: $0) }.min().map { (rank: $0, index: index, option: option) }
        }
        var options = matches.sorted { ($0.rank, $0.index) < ($1.rank, $1.index) }.map(\.option)
        if !trimmed.isEmpty, !model.workspaces.contains(where: { $0.name.lowercased() == trimmed.lowercased() }) {
            options.append(CommandOption(title: "New workspace “\(trimmed)”") { self.newWorkspace(name: trimmed) })
        }
        return options
    }

    func openCommand() {
        helpOpen = false
        query = ""
        selected = 0
        scripts = commands.list()
        inputFor = nil
        commandOpen = true
    }

    func closeCommand() {
        guard commandOpen else { return }
        commandOpen = false
        inputFor = nil
        panel?.makeFirstResponder(nil)
    }

    func moveCommand(_ step: Int) {
        let count = commandOptions.count
        guard count > 0 else { return }
        selected = (selected + step + count) % count
    }

    func runCommand(at index: Int) {
        if let script = inputFor {
            let input = query.trimmingCharacters(in: .whitespaces)
            if !input.isEmpty { commands.run(script, input: input) }
            return
        }
        let options = commandOptions
        guard options.indices.contains(index) else { return }
        if !options[index].keepsOpen { closeCommand() }
        options[index].run()
    }
}

struct CommandBar: View {
    @ObservedObject var mode: PaneMode
    @FocusState private var focused: Bool

    var body: some View {
        let options = mode.commandOptions
        ZStack(alignment: .top) {
            Color.black.opacity(0.3).contentShape(Rectangle()).onTapGesture { mode.closeCommand() }
            VStack(spacing: 8) {
                TextField(mode.inputFor?.input ?? "Go to a workspace or run a command", text: $mode.query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 18))
                    .focused($focused)
                    .onAppear { focused = true }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                if mode.inputFor == nil {
                    Divider().overlay(Color.white.opacity(0.15))
                    ScrollViewReader { scroller in
                        ScrollView {
                            VStack(spacing: 2) {
                                ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                                    CommandRow(option: option, selected: index == mode.selected)
                                        .id(index)
                                        .onHover { if $0 { mode.selected = index } }
                                        .onTapGesture { mode.runCommand(at: index) }
                                }
                            }
                        }
                        .frame(maxHeight: 340)
                        .fixedSize(horizontal: false, vertical: true)
                        .onChange(of: mode.selected) { scroller.scrollTo($0) }
                    }
                }
            }
            .foregroundStyle(.white)
            .padding(14)
            .frame(width: 520)
            .background(RoundedRectangle(cornerRadius: 14).fill(Color(white: 0.07, opacity: 0.96)))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.white.opacity(0.2)))
            .shadow(color: .black.opacity(0.5), radius: 30, y: 10)
            .padding(.top, 130)
        }
    }
}

private struct CommandRow: View {
    let option: CommandOption
    let selected: Bool

    var body: some View {
        HStack(spacing: 8) {
            Text(option.title).lineLimit(1)
            if option.current {
                Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.accentColor)
            }
            Spacer()
            if let subtitle = option.subtitle {
                Text(subtitle).font(.system(size: 12)).foregroundStyle(Color.white.opacity(0.55))
            }
            if let key = option.key {
                Text(key)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(Color.white.opacity(0.75))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(RoundedRectangle(cornerRadius: 4).fill(Color.white.opacity(0.12)))
                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.white.opacity(0.2)))
            }
        }
        .font(.system(size: 14))
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 8).fill(selected ? Color.accentColor.opacity(0.35) : Color.clear))
        .contentShape(Rectangle())
    }
}
