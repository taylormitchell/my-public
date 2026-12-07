import SwiftUI

/// The confirming button of a form: runs `action`, shows its failure in place, and goes back (a pushed editor) or closes (a sheet) when it succeeds (CMD-05).
struct SaveButton: View {
    var title = "Save"
    var disabled = false
    @Binding var error: String?
    let action: () async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false

    var body: some View {
        Button(title) {
            Task {
                saving = true
                error = nil
                do {
                    try await action()
                    dismiss()
                } catch where !error.isCancellation {
                    self.error = error.localizedDescription
                } catch {}
                saving = false
            }
        }
        .fontWeight(.semibold)
        .disabled(disabled || saving)
    }
}

extension View {
    /// A failed save, in red under the form's fields.
    func errorFooter(_ error: String?) -> some View {
        safeAreaInset(edge: .bottom) {
            if let error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(.bar)
                    .accessibilityIdentifier("form-error")
            }
        }
    }
}

/// A text field's editor (TDO-06): Description in full as Markdown, the rest as a line or a list.
struct TextFieldEditor: View {
    let field: TodoField
    let initial: String
    /// Gets the text trimmed, or nil when it is empty (which clears the field).
    let save: (String?) async throws -> Void
    @State private var text: String
    @State private var selection: TextSelection?
    @State private var linking = false
    @State private var error: String?
    @FocusState private var focused: Bool

    init(field: TodoField, initial: String, save: @escaping (String?) async throws -> Void) {
        self.field = field
        self.initial = initial
        self.save = save
        _text = State(initialValue: initial)
    }

    var body: some View {
        Form {
            Section {
                TextField(field.title, text: $text, selection: $selection, axis: .vertical)
                    .lineLimit(lines)
                    .focused($focused)
                    .keyboardType(field == .url ? .URL : .default)
                    .textInputAutocapitalization(field == .url || field == .links ? .never : .sentences)
                    .autocorrectionDisabled(field == .url || field == .links)
                    .accessibilityIdentifier("field-text")
            } footer: {
                if let footer { Text(footer) }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .keyboardBar(visible: focused) {
            if field == .description || field == .next || field == .review {
                Button { linking = true } label: { Label("Insert Item Link", systemImage: "at").labelStyle(.iconOnly) }
            }
            Spacer()
            Button("Done") { focused = false }.fontWeight(.semibold)
        }
        .sheet(isPresented: $linking, onDismiss: { focused = true }) {
            OriItemChooser(title: "Link to Item") { item in
                linking = false
                text.insertAtCaret("[[\(item.path)]]", &selection)
            }
        }
        .errorFooter(error)
        .navigationTitle(field.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                SaveButton(error: $error) { try await save(text.trimmed) }
            }
        }
        .task {
            try? await Task.sleep(for: .milliseconds(500))
            focused = true
        }
    }

    private var lines: ClosedRange<Int> {
        switch field {
        case .description: 8 ... 20
        case .links: 4 ... 12
        default: 1 ... 5
        }
    }

    private var footer: String? {
        switch field {
        case .description: "Markdown"
        case .links: "One link per line"
        default: nil
        }
    }
}

/// Reminder (SCH-05): one date and time. `save` gets the date, or nil for Clear Reminder.
struct ReminderForm: View {
    let initial: Date?
    let save: (Date?) async throws -> Void
    @State private var date: Date
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    init(initial: Date?, save: @escaping (Date?) async throws -> Void) {
        self.initial = initial
        self.save = save
        let tomorrowMorning = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()) ?? Date()
        _date = State(initialValue: initial ?? tomorrowMorning)
    }

    var body: some View {
        Form {
            Section {
                DatePicker("Remind At", selection: $date).datePickerStyle(.graphical)
            } footer: {
                if date < Date() { Text("This time is in the past and will be delivered on the next delivery pass.") }
            }
            if initial != nil {
                Section {
                    Button("Clear Reminder", role: .destructive) {
                        Task {
                            do {
                                try await save(nil)
                                dismiss()
                            } catch where !error.isCancellation {
                                self.error = error.localizedDescription
                            } catch {}
                        }
                    }
                }
            }
        }
        .errorFooter(error)
        .navigationTitle("Reminder")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                SaveButton(error: $error) {
                    try await save(date)
                    ReminderNotifications.shared.askPermission()
                }
            }
        }
    }
}

/// Blocked (TDO-09): why, and the todo it waits on. Applies on Save; Unblock clears both. `save` gets the patch value for `blocked`.
struct BlockedForm: View {
    let todo: TodoDetail
    let save: (PatchValue) async throws -> Void
    @State private var reason: String
    @State private var blocker: OriBlocker?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    init(todo: TodoDetail, save: @escaping (PatchValue) async throws -> Void) {
        self.todo = todo
        self.save = save
        _reason = State(initialValue: todo.item.frontmatter["blocked"]?["reason"]?.string ?? "")
        _blocker = State(initialValue: todo.blocker)
    }

    var body: some View {
        Form {
            Section("Reason") {
                TextField("Why is this blocked?", text: $reason, axis: .vertical)
                    .lineLimit(3 ... 6)
                    .accessibilityIdentifier("blocked-reason")
            }
            Section("Blocker") {
                NavigationLink {
                    BlockerChooser(excluding: todo.path, selection: $blocker)
                } label: {
                    if let blocker {
                        TodoPickRow(state: .ready, title: blocker.label, location: Self.location(blocker.path))
                    } else {
                        Text("None").foregroundStyle(.secondary)
                    }
                }
                .accessibilityIdentifier("blocked-blocker")
            }
            Section {
                Button("Unblock", role: .destructive) {
                    Task {
                        do {
                            try await save(.null)
                            dismiss()
                        } catch where !error.isCancellation {
                            self.error = error.localizedDescription
                        } catch {}
                    }
                }
            }
        }
        .errorFooter(error)
        .navigationTitle("Blocked")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                SaveButton(error: $error) {
                    var blocked: [String: PatchValue] = [:]
                    if let reason = reason.trimmed { blocked["reason"] = .string(reason) }
                    if let blocker { blocked["by"] = .string(blocker.id) }
                    if blocker?.id == todo.id { throw OriError(message: "A todo cannot block itself.") }
                    try await save(blocked.isEmpty ? .null : .object(blocked))
                }
            }
        }
    }

    fileprivate static func location(_ path: String) -> String {
        path.split(separator: "/").dropLast().suffix(3).joined(separator: " › ")
    }
}

struct TodoPickRow: View {
    let state: TodoState
    let title: String
    let location: String

    var body: some View {
        HStack(spacing: 12) {
            TodoGlyph(state: state).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).lineLimit(2)
                if !location.isEmpty { Text(location).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
            }
        }
    }
}

/// The todo chooser the blocker row pushes: the todos beside this one, then a search over all of them.
struct BlockerChooser: View {
    let excluding: String
    @Binding var selection: OriBlocker?
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var found: [OriItem] = []
    @State private var searching = false

    var body: some View {
        List {
            Button { selection = nil; dismiss() } label: { Text("No Blocker").foregroundStyle(.primary) }
            ForEach(candidates) { item in
                if let id = item.frontmatter["id"]?.string {
                    Button {
                        selection = OriBlocker(id: id, path: item.path, title: item.title, terminal: false)
                        dismiss()
                    } label: {
                        TodoPickRow(state: item.todoState, title: item.label, location: BlockedForm.location(item.path))
                    }
                    .foregroundStyle(.primary)
                    .accessibilityIdentifier("blocker-\(item.label)")
                }
            }
            if searching { ProgressView() }
        }
        .navigationTitle("Blocker")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search todos")
        .task { await store.open((excluding as NSString).deletingLastPathComponent) }
        .task(id: query) {
            guard let text = query.trimmed else { found = []; return }
            searching = true
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { found = (try? await store.api.searchTodos(text)) ?? [] }
            searching = false
        }
    }

    private var candidates: [OriItem] {
        let parent = (excluding as NSString).deletingLastPathComponent
        let beside = store.listings[parent]?.entries.filter { $0.isTodo } ?? []
        return (query.trimmed == nil ? beside : found).filter { $0.path != excluding }
    }
}
