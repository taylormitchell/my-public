import SwiftUI
import OriEngine

/// Workspace Settings (WSP-04): where new things go and the OpenCode servers; applies on Save.
struct OriSettingsSheet: View {
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var backends: Backends
    @EnvironmentObject private var workspace: Workspace
    @EnvironmentObject private var presenter: OriPresenter
    @AppStorage("oriBackend") private var backend = OriBackend.rust.rawValue
    @Environment(\.dismiss) private var dismiss
    @State private var original: OriWorkspaceSettings?
    @State private var settings: OriWorkspaceSettings?
    @State private var form: SettingsForm?
    @State private var stored: OriFormSettings?
    @State private var formEdits: [JSONValue: JSONValue] = [:]
    @State private var adding = false
    @State private var server = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Ori runs on", selection: $backend) {
                        Text("This iPhone").tag(OriBackend.rust.rawValue)
                        Text("my-pc").tag(OriBackend.remote.rawValue)
                    }
                    if OriBackend(rawValue: backend)?.runsOnPhone == true {
                        NavigationLink("Index and timings") { OriTimingsView(backends: backends) }
                    }
                } footer: {
                    Text("This iPhone reads and writes the synced copy of the workspace with the Rust engine; agent sessions and databases come from my-pc. my-pc is the service. Switching reopens Ori.")
                }
                Section {
                    Button { presenter.sheet = .syncSetup } label: {
                        LabeledContent("Sync Token", value: workspace.ownToken ? "Set" : "Shared key")
                    }
                    NavigationLink("Sync and diagnostics") { SyncInspectView(activity: workspace.activity, status: workspace.status) }
                } footer: {
                    SyncStatusText(status: workspace.status)
                }
                if let binding = Binding($settings) {
                    Section {
                        LabeledContent("Root", value: store.workspaceName)
                    }
                    Section {
                        destination("Default", binding.defaultParent, "tray.fill", .gray)
                        destination("Todos", binding.todoParent, "checkmark.square.fill", .blue)
                        destination("Saved Views", binding.viewParent, "line.3.horizontal.decrease.circle.fill", .indigo)
                        destination("Notes", binding.notesParent, "note.text", .orange)
                    } header: {
                        Text("Destinations")
                    } footer: {
                        Text("Where new items go when you create them from Home or search.")
                    }
                    Section("OpenCode Servers") {
                        ForEach(binding.wrappedValue.opencodeServers, id: \.self) { Text($0) }
                            .onDelete { binding.wrappedValue.opencodeServers.remove(atOffsets: $0) }
                        Button { server = ""; adding = true } label: { Label("Add Server", systemImage: "plus") }
                    }
                } else if let error {
                    Text(error).foregroundStyle(.secondary)
                } else {
                    ProgressView()
                }
                ForEach(form?.sections ?? []) { section in
                    Section {
                        ForEach(section.fields) { field in
                            control(field)
                            if let description = field.description {
                                Text(description).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text(section.title)
                    }
                }
                if settings != nil, let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("Workspace Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.fontWeight(.semibold).disabled(settings == nil || (settings == original && formEdits.isEmpty))
                }
            }
            .alert("Add Server", isPresented: $adding) {
                TextField("Name or URL", text: $server).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Cancel", role: .cancel) {}
                Button("Add") { if let name = server.trimmed, settings?.opencodeServers.contains(name) == false { settings?.opencodeServers.append(name) } }
            }
            .task {
                do {
                    let loaded = try await store.api.settings()
                    original = loaded
                    settings = loaded
                    let config = try await store.api.formSettings()
                    stored = config
                    form = formSections(config)
                } catch where !error.isCancellation {
                    self.error = error.localizedDescription
                } catch {}
            }
        }
        .presentationDetents([.large])
    }

    private func destination(_ title: String, _ path: Binding<String>, _ symbol: String, _ color: Color) -> some View {
        NavigationLink {
            FolderChooser(title: title, selection: path)
        } label: {
            LabeledContent {
                Text(path.wrappedValue.isEmpty ? store.workspaceName : (path.wrappedValue as NSString).lastPathComponent)
            } label: {
                Label {
                    Text(title)
                } icon: {
                    Image(systemName: symbol)
                        .font(.footnote)
                        .foregroundStyle(.white)
                        .frame(width: 28, height: 28)
                        .background(color, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
            }
        }
    }

    @ViewBuilder private func control(_ field: SettingsForm.Field) -> some View {
        let value = formEdits[field.target] ?? field.value
        switch field.kind {
        case "toggle":
            Toggle(field.label, isOn: Binding(get: { value == .bool(true) }, set: { formEdits[field.target] = .bool($0) }))
        case "choice":
            Picker(field.label, selection: Binding(get: { value.string ?? "" }, set: { formEdits[field.target] = .string($0) })) {
                ForEach(field.options ?? [], id: \.value) { Text($0.label).tag($0.value) }
            }
            .pickerStyle(.menu)
        default:
            TextField(field.label, text: Binding(get: { value.string ?? "" }, set: { formEdits[field.target] = .string($0) }))
        }
    }

    private func formSections(_ config: OriFormSettings) -> SettingsForm? {
        let json = settingsForm(pluginsJson: store.pluginsJSON, displayJson: jsonString(config.display), integrationsJson: jsonString(config.integrations))
        return try? JSONDecoder().decode(SettingsForm.self, from: Data(json.utf8))
    }

    /// The `display` and `integrations` the form's edits change, as `ori-view` builds them for `/settings/update`.
    private func formPatch() throws -> [String: JSONValue] {
        guard let stored, !formEdits.isEmpty else { return [:] }
        let changes = formEdits.map { FormChange(target: $0.key, value: $0.value) }
        let patch = settingsPatch(changesJson: jsonString(changes), displayJson: jsonString(stored.display))
        return try JSONDecoder().decode([String: JSONValue].self, from: Data(patch.utf8))
    }

    private func jsonString<T: Encodable>(_ value: T) -> String {
        (try? JSONEncoder().encode(value)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    private func save() async {
        guard let settings, let original else { return }
        do {
            try await store.api.updateSettings(settings, expected: original, form: try formPatch())
            await store.loadHome()
            await store.refresh()
            dismiss()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }
}

/// The settings form `ori-view` gives (`settings_form.rs`): sections of toggles, choices and text fields, each with the value it holds and the target it writes.
struct SettingsForm: Decodable {
    struct Field: Decodable, Identifiable {
        let label: String
        let description: String?
        let kind: String
        let options: [PluginOption]?
        let value: JSONValue
        let target: JSONValue

        var id: JSONValue { target }
    }

    struct Section: Decodable, Identifiable {
        let title: String
        let fields: [Field]

        var id: String { title }
    }

    let sections: [Section]
}

/// One edit the form made, as `settings_patch` takes it.
private struct FormChange: Encodable {
    let target: JSONValue
    let value: JSONValue
}
