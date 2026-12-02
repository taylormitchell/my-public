import SwiftUI

extension OriAPI {
    private struct QueryFields: Encodable { let query: String; let sort: String?; let group: String? }
    private struct QueryCreate: Encodable { let parentPath: String; let title: String; let fields: QueryFields }
    private struct Evaluate: Encodable { let expression: String; let asOf: String; let timeZone: String }
    private struct Evaluated: Decodable { let items: [OriItem] }
    private struct Created: Decodable { let path: String }

    func createQuery(parent: String, title: String, expression: String, sort: String?, group: String?) async throws -> String {
        let body = QueryCreate(parentPath: parent, title: title, fields: QueryFields(query: expression, sort: sort, group: group))
        return try JSONDecoder().decode(Created.self, from: try await transport.call("/query/create", body: JSONEncoder().encode(body))).path
    }

    func evaluate(_ expression: String) async throws -> [OriItem] {
        let data = try await transport.call("/query/evaluate", body: JSONEncoder().encode(Evaluate(expression: expression, asOf: Self.today, timeZone: Self.timeZone)))
        return try JSONDecoder().decode(Evaluated.self, from: data).items
    }
}

/// New Query (QRY-09, NEW-03): name, expression, sort and grouping, where it is saved, and a live preview of what the expression finds. From a folder, `parent` is that folder and the expression starts as its contents.
struct OriNewQuerySheet: View {
    private static let sorts: [(String, String?)] = [("None", nil), ("Due", "due"), ("Newest", "-createdAt"), ("Title", "title")]

    let parent: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var expression = ""
    @State private var sort: String?
    @State private var group = PageGrouping.none
    @State private var saveIn = ""
    @State private var preview: [OriItem] = []
    @State private var previewError: String?
    @State private var saving = false
    @State private var error: String?
    @State private var ready = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name).accessibilityIdentifier("query-name")
                }
                Section {
                    TextField("Query", text: $expression, axis: .vertical)
                        .font(.body.monospaced())
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("query-expression")
                } header: {
                    Text("Query")
                } footer: {
                    Text("Fields like type, status, due, tag and assignee; for example due<=today.")
                }
                Section {
                    Picker("Sort By", selection: $sort) {
                        ForEach(Self.sorts, id: \.0) { Text($0.0).tag($0.1) }
                    }
                    Picker("Group By", selection: $group) {
                        ForEach(PageGrouping.allCases) { Text($0.label).tag($0) }
                    }
                    NavigationLink {
                        FolderChooser(title: "Save In", selection: $saveIn)
                    } label: {
                        LabeledContent("Save In", value: saveIn.isEmpty ? store.workspaceName : (saveIn as NSString).lastPathComponent)
                    }
                }
                Section {
                    if let previewError {
                        Text(previewError).foregroundStyle(.red)
                    } else if preview.isEmpty {
                        Text(expression.trimmed == nil ? "Type a query to preview it" : "No results").foregroundStyle(.secondary)
                    }
                    ForEach(preview.prefix(25)) { SearchItemRow(item: $0, onPick: { _ in }) }
                } header: {
                    Text(expression.trimmed == nil ? "Preview" : "Preview · \(preview.count) Results")
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("New Query")
            .navigationBarTitleDisplayMode(.inline)
            .scrollDismissesKeyboard(.immediately)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { Task { await create() } }
                        .fontWeight(.semibold)
                        .disabled(name.trimmed == nil || expression.trimmed == nil || saving)
                }
            }
            .task { await prepare() }
            .task(id: expression) {
                guard ready, let text = expression.trimmed else { preview = []; previewError = nil; return }
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                do {
                    preview = try await store.api.evaluate(text)
                    previewError = nil
                } catch where error.isCancellation {
                } catch {
                    preview = []
                    previewError = error.localizedDescription
                }
            }
        }
        .presentationDetents([.large])
    }

    private func prepare() async {
        let views = (try? await store.api.settings().viewParent) ?? "views"
        saveIn = views
        if parent != views, !parent.isEmpty, expression.isEmpty { expression = "directory:\(parent)" }
        ready = true
    }

    private func create() async {
        guard let name = name.trimmed, let expression = expression.trimmed else { return }
        saving = true
        do {
            let path = try await store.api.createQuery(parent: saveIn, title: name, expression: expression, sort: sort, group: group == .none ? nil : group.rawValue)
            await store.load(saveIn)
            dismiss()
            nav.openPage(path)
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
            saving = false
        } catch {}
    }
}

/// Picks a folder of the workspace by walking it (WSP-04): a row opens a folder, and Choose takes the one shown.
struct FolderChooser: View {
    let title: String
    @Binding var selection: String
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var current: String?
    @State private var folders: [OriItem] = []
    @State private var loaded = false

    private var path: String { current ?? selection }

    var body: some View {
        List {
            Section {
                Button {
                    selection = path
                    dismiss()
                } label: {
                    Label("Choose “\(path.isEmpty ? store.workspaceName : (path as NSString).lastPathComponent)”", systemImage: selection == path ? "checkmark.circle.fill" : "checkmark.circle")
                }
                .accessibilityIdentifier("choose-folder")
                if !path.isEmpty {
                    Button { current = (path as NSString).deletingLastPathComponent } label: { Label("Enclosing Folder", systemImage: "arrow.up") }
                }
            }
            Section("Folders") {
                ForEach(folders) { folder in
                    Button { current = folder.path } label: { Label(folder.label, systemImage: "folder") }
                }
                if loaded, folders.isEmpty { Text("No folders").foregroundStyle(.secondary) }
            }
        }
        .navigationTitle(path.isEmpty ? title : (path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: path) {
            loaded = false
            if let listing = try? await store.api.list(path) { folders = listing.entries.filter { $0.kind == .folder && !$0.hasQuery } }
            loaded = true
        }
    }
}
