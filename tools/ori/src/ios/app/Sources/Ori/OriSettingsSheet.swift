import SwiftUI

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
                if settings != nil, let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("Workspace Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.fontWeight(.semibold).disabled(settings == nil || settings == original)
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

    private func save() async {
        guard let settings, let original else { return }
        do {
            try await store.api.updateSettings(settings, expected: original)
            await store.loadHome()
            await store.refresh()
            dismiss()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }
}
