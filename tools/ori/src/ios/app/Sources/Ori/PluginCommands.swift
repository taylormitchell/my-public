import SwiftUI

/// The commands plugins add (`/plugins/commands`), which every client draws the same way: one list, one form, the effects the server answers with.
struct PluginOption: Decodable, Hashable {
    let value: String
    let label: String
    let description: String?
}

struct PluginField: Decodable, Identifiable, Hashable {
    let name: String
    let label: String
    let required: Bool
    let kind: String
    let options: [PluginOption]?
    let dynamic: Bool
    let provider: String?

    var id: String { name }
}

struct PluginCommandSpec: Decodable, Identifiable, Hashable {
    struct When: Decodable, Hashable {
        let selection: String
        let provider: String?
    }

    let id: String
    let plugin: String
    let name: String
    let icon: String?
    let when: When
    let input: [PluginField]

    /// A command a todo with no assignee offers on its own, such as starting an agent.
    var startsFromTodo: Bool { when.provider == nil && ["todo", "optional-todo"].contains(when.selection) }
}

struct PluginsAnswer: Decodable { let commands: [PluginCommandSpec] }

enum PluginEffect: Decodable {
    case open(String), toast(String), navigate(String), terminal(fallback: String?), unknown

    private enum Keys: String, CodingKey { case kind, url, message, path, fallbackUrl }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "open": self = .open(try c.decode(String.self, forKey: .url))
        case "toast": self = .toast(try c.decode(String.self, forKey: .message))
        case "navigate": self = .navigate(try c.decode(String.self, forKey: .path))
        case "terminal": self = .terminal(fallback: try c.decodeIfPresent(String.self, forKey: .fallbackUrl))
        default: self = .unknown
        }
    }
}

struct PluginRun: Decodable { let effects: [PluginEffect] }

extension OriAPI {
    private struct OptionsRequest: Encodable { let id: String; let field: String; let paths: [String]; let input: [String: String] }
    private struct RunRequest: Encodable { let id: String; let paths: [String]; let input: [String: String] }
    private struct Options: Decodable { let options: [PluginOption] }

    /// The `/plugins/commands` answer as the server gave it, which `ori-view` takes as it is.
    func pluginsAnswer() async throws -> Data {
        try await transport.call("/plugins/commands", body: Data("{}".utf8))
    }

    func pluginOptions(_ id: String, field: String, paths: [String], input: [String: String]) async throws -> [PluginOption] {
        let data = try await transport.call("/plugins/command/options", body: JSONEncoder().encode(OptionsRequest(id: id, field: field, paths: paths, input: input)))
        return try JSONDecoder().decode(Options.self, from: data).options
    }

    func runPlugin(_ id: String, paths: [String], input: [String: String]) async throws -> PluginRun {
        let data = try await transport.call("/plugins/command/run", body: JSONEncoder().encode(RunRequest(id: id, paths: paths, input: input)))
        return try JSONDecoder().decode(PluginRun.self, from: data)
    }
}

extension OriStore {
    /// Loads the plugin commands once my-pc answers, and gives them to `ori-view`, which offers them where their `when` applies.
    func loadPlugins() async {
        guard pluginCommands.isEmpty else { return }
        let work = Trace.shared.begin("work", "load plugins")
        // Asked every 5 seconds until my-pc answers.
        defer { Trace.shared.end(work, routine: true) }
        guard let data = try? await api.pluginsAnswer(), let answer = try? JSONDecoder().decode(PluginsAnswer.self, from: data) else { return }
        let json = String(decoding: data, as: UTF8.self)
        try? source.core.setPlugins(answer: json)
        pluginsJSON = json
        pluginCommands = Dictionary(answer.commands.map { ($0.id, $0) }) { first, _ in first }
        source.invalidate()
        liveRevision += 1
    }

    /// Carries out what a plugin command answered: opens, toasts, navigation, and a terminal's web fallback, since the phone has no terminal. What it wrote reaches the phone with the next sync.
    func apply(_ run: PluginRun, nav: OriNav) {
        for effect in run.effects {
            switch effect {
            case .open(let url): if let url = URL(string: url) { UIApplication.shared.open(url) }
            case .toast(let message): Notices.shared.show(message)
            case .navigate(let path): nav.openPage(path)
            case .terminal(let fallback):
                if let fallback, let url = URL(string: fallback) { UIApplication.shared.open(url) } else { Notices.shared.show("This needs a terminal") }
            case .unknown: break
            }
        }
    }
}

extension CommandRunner {
    /// A plugin command: a form first when it asks for input, else it runs at once.
    func runPlugin(_ command: PluginCommandSpec, _ paths: [String], _ finish: @escaping () -> Void) {
        guard command.input.isEmpty else {
            presenter.sheet = .pluginCommand(id: command.id, paths: paths)
            return finish()
        }
        Task {
            do {
                store.apply(try await store.api.runPlugin(command.id, paths: paths, input: [:]), nav: nav)
                await store.refresh()
            } catch where !error.isCancellation {
                store.banner = "\(command.name): \(error.localizedDescription)"
            } catch {}
            finish()
        }
    }
}

/// The form of a plugin command: a field for each input it asks for, then Run. A choice's options come from the plugin when it works them out, again whenever another choice changes.
struct OriPluginCommandSheet: View {
    let id: String
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @Environment(\.dismiss) private var dismiss
    @State private var values: [String: String] = [:]
    @State private var titles: [String: String] = [:]
    @State private var options: [String: [PluginOption]] = [:]
    @State private var running = false
    @State private var error: String?

    private var command: PluginCommandSpec? { store.pluginCommands[id] }

    var body: some View {
        NavigationStack {
            Form {
                if let command {
                    ForEach(command.input) { field in
                        Section { control(field, command) } header: { if field.kind != "choice" { Text(field.label) } } footer: { if !field.required { Text("Optional") } }
                    }
                }
            }
            .errorFooter(error)
            .navigationTitle(command?.name.replacingOccurrences(of: "…", with: "") ?? "Command")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await run() } } label: { Text("Run") }
                        .buttonStyle(.borderedProminent)
                        .disabled(running || !complete)
                        .accessibilityIdentifier("plugin-run")
                }
            }
            .task(id: choiceKey) { await loadOptions() }
        }
        .presentationDetents([.medium, .large])
    }

    private var complete: Bool {
        command?.input.allSatisfy { !$0.required || values[$0.name]?.trimmed != nil } ?? false
    }

    /// What the dynamic choices depend on: the other fields' choices.
    private var choiceKey: String {
        (command?.input ?? []).filter { $0.kind == "choice" || $0.kind == "link" }.map { "\($0.name)=\(values[$0.name] ?? "")" }.joined(separator: "&")
    }

    @ViewBuilder private func control(_ field: PluginField, _ command: PluginCommandSpec) -> some View {
        let binding = Binding(get: { values[field.name] ?? "" }, set: { values[field.name] = $0 })
        switch field.kind {
        case "multiline":
            TextField("", text: binding, axis: .vertical).lineLimit(4 ... 12).accessibilityIdentifier("plugin-field-\(field.name)")
        case "choice":
            let choices = field.options ?? options[field.name] ?? []
            Picker(field.label, selection: binding) {
                if !field.required { Text("None").tag("") }
                ForEach(choices, id: \.value) { choice in Text(choice.label).tag(choice.value) }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("plugin-field-\(field.name)")
        case "link":
            NavigationLink {
                PluginLinkPicker(field: field) { result in
                    values[field.name] = result.uri
                    titles[field.name] = result.title
                }
            } label: {
                Text(titles[field.name] ?? (values[field.name]?.trimmed ?? "Choose…")).foregroundStyle(values[field.name]?.trimmed == nil ? .secondary : .primary)
            }
            .accessibilityIdentifier("plugin-field-\(field.name)")
        default:
            TextField("", text: binding).accessibilityIdentifier("plugin-field-\(field.name)")
        }
    }

    private func loadOptions() async {
        guard let command else { return }
        for field in command.input where field.kind == "choice" && field.dynamic {
            guard let found = try? await store.api.pluginOptions(command.id, field: field.name, paths: paths, input: values.filter { $0.key != field.name && !$0.value.isEmpty }) else { continue }
            options[field.name] = found
            if let current = values[field.name], !current.isEmpty, found.contains(where: { $0.value == current }) { continue }
            values[field.name] = field.required ? found.first?.value : nil
        }
        for field in command.input where field.kind == "choice" && !field.dynamic && field.required && values[field.name] == nil {
            values[field.name] = field.options?.first?.value
        }
    }

    private func run() async {
        guard let command else { return }
        running = true
        error = nil
        do {
            let input = values.filter { !$0.value.isEmpty }
            let result = try await store.api.runPlugin(command.id, paths: paths, input: input)
            store.apply(result, nav: nav)
            dismiss()
            await store.refresh()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
        running = false
    }
}

/// A `link` field's chooser, pushed over the form and popped when something is picked.
private struct PluginLinkPicker: View {
    let field: PluginField
    let pick: (OriLinkResult) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        LinkChooser(provider: field.provider, title: field.label) { result in
            pick(result)
            dismiss()
        }
    }
}
