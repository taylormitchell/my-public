import SwiftUI

/// Schedule on its own, for the row menu's Schedule… on one or more todos. From Details the same editor is pushed instead.
struct OriScheduleSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var presenter: OriPresenter
    @State private var todos: [TodoDetail]?
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            Group {
                if let todos {
                    ScheduleForm(
                        todos: todos,
                        apply: { patch in
                            try await store.api.updateTodos(paths, patch)
                            await store.refresh()
                        },
                        quick: { action in
                            try await store.api.scheduleTodos(paths, action)
                            await store.refresh()
                        }
                    )
                } else if let failure {
                    ContentUnavailableView("Could Not Load", systemImage: "exclamationmark.triangle", description: Text(failure))
                } else {
                    ProgressView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { presenter.sheet = nil } }
            }
        }
        .presentationDetents([.large])
        .task {
            do {
                let api = store.api
                todos = try await withThrowingTaskGroup(of: (Int, TodoDetail).self) { group in
                    for (index, path) in paths.enumerated() { group.addTask { (index, try await api.todo(path)) } }
                    return try await group.reduce(into: []) { $0.append($1) }.sorted { $0.0 < $1.0 }.map(\.1)
                }
            } catch where !error.isCancellation {
                failure = error.localizedDescription
            } catch {}
        }
    }
}

private enum ScheduleRoute: Hashable {
    case `repeat`, reminder, note
}

/// Schedule (SCH-01 to SCH-05): quick choices, a date, start and do-by split, repeat, reminder and note. A quick choice applies at once; the rest applies on Save (CMD-05). `apply` writes a patch to the todos and `quick` applies a quick choice to them.
struct ScheduleForm: View {
    let todos: [TodoDetail]
    let apply: (TodoPatch) async throws -> Void
    let quick: (QuickSchedule) async throws -> Void

    @State private var from: String?
    @State private var by: String?
    @State private var split: Bool
    @State private var repeats: String
    @State private var note: String
    @State private var reminder: Date?
    @State private var reminderChanged = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    private let mixed: Bool

    init(todos: [TodoDetail], apply: @escaping (TodoPatch) async throws -> Void, quick: @escaping (QuickSchedule) async throws -> Void) {
        self.todos = todos
        self.apply = apply
        self.quick = quick
        let schedules = todos.map { Schedule($0.item.frontmatter) ?? Schedule() }
        let same = schedules.allSatisfy { $0 == schedules[0] }
        let start = same ? schedules[0] : Schedule()
        mixed = !same
        _from = State(initialValue: start.from)
        _by = State(initialValue: start.by)
        _split = State(initialValue: start.from != start.by)
        _repeats = State(initialValue: start.repeats ?? "")
        _note = State(initialValue: start.note ?? "")
        _reminder = State(initialValue: todos.count == 1 ? todos[0].item.frontmatter["reminder"]?["at"]?.string.flatMap(CalendarDate.instant) : nil)
    }

    var body: some View {
        Form {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(QuickSchedule.allCases, id: \.self) { tile($0) }
                    }
                    .padding(.horizontal, 16)
                }
                .listRowInsets(EdgeInsets(top: 12, leading: 0, bottom: 12, trailing: 0))
                .listRowBackground(Color.clear)
            }
            Section {
                if split {
                    DatePicker("Start", selection: fromDate, displayedComponents: .date)
                    DatePicker("Do by", selection: byDate, displayedComponents: .date)
                } else {
                    DatePicker("Do by", selection: singleDate, displayedComponents: .date).datePickerStyle(.graphical)
                }
                Toggle("Split into Start and Do-by Dates", isOn: splitBinding)
            }
            Section {
                NavigationLink(value: ScheduleRoute.repeat) {
                    LabeledContent { Text(repeats.isEmpty ? "Never" : repeats.capitalized) } label: { Label { Text("Repeat") } icon: { FieldBadge(symbol: "repeat", color: .gray) } }
                }
                if todos.count == 1 {
                    NavigationLink(value: ScheduleRoute.reminder) {
                        LabeledContent { Text(reminder.map { CalendarDate.reminderLabel(CalendarDate.iso($0)) } ?? "None") } label: { Label { Text("Reminder") } icon: { FieldBadge(symbol: "bell.fill", color: .orange) } }
                    }
                }
                NavigationLink(value: ScheduleRoute.note) {
                    LabeledContent { Text(note.isEmpty ? "Add" : note).lineLimit(1) } label: { Label { Text("Note") } icon: { FieldBadge(symbol: "pencil", color: .gray) } }
                }
            }
            Section {
                Button("Clear Schedule", role: .destructive) {
                    Task {
                        do {
                            try await apply(["schedule": .null])
                            dismiss()
                        } catch where !error.isCancellation {
                            self.error = error.localizedDescription
                        } catch {}
                    }
                }
            } footer: {
                if todos.count > 1 { Text("Save sets this schedule on each of the \(todos.count) selected todos.") }
            }
        }
        .errorFooter(error)
        .navigationTitle(todos.count > 1 ? "Schedule \(todos.count) Todos" : "Schedule")
        .navigationSubtitle(todos.count == 1 ? todos[0].label : "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                SaveButton(disabled: mixed && by == nil && from == nil && repeats.isEmpty, error: $error) { try await save() }
            }
        }
        .navigationDestination(for: ScheduleRoute.self) { route in
            switch route {
            case .repeat: RepeatEditor(repeats: $repeats)
            case .reminder:
                ReminderForm(initial: reminder) { date in
                    reminder = date
                    reminderChanged = true
                }
            case .note: NoteEditor(note: $note)
            }
        }
    }

    // MARK: Dates

    private var singleDate: Binding<Date> {
        Binding(
            get: { by.flatMap(CalendarDate.date) ?? from.flatMap(CalendarDate.date) ?? Date() },
            set: { date in
                from = CalendarDate.string(date)
                by = from
            }
        )
    }

    private var fromDate: Binding<Date> {
        Binding(get: { (from ?? by).flatMap(CalendarDate.date) ?? Date() }, set: { from = CalendarDate.string($0) })
    }

    private var byDate: Binding<Date> {
        Binding(get: { (by ?? from).flatMap(CalendarDate.date) ?? Date() }, set: { by = CalendarDate.string($0) })
    }

    private var splitBinding: Binding<Bool> {
        Binding(
            get: { split },
            set: { on in
                if on {
                    let date = by ?? from ?? CalendarDate.today
                    from = date
                    by = date
                } else if let date = by ?? from {
                    from = date
                    by = date
                }
                split = on
            }
        )
    }

    // MARK: Quick tiles and Save

    private func tile(_ action: QuickSchedule) -> some View {
        Button {
            Task {
                do {
                    try await quick(action)
                    dismiss()
                } catch where !error.isCancellation {
                    self.error = error.localizedDescription
                } catch {}
            }
        } label: {
            VStack(spacing: 4) {
                Image(systemName: action.symbol).font(.title3).foregroundStyle(action.color)
                Text(action.title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                Text(action.hint.isEmpty ? " " : action.hint).font(.caption).foregroundStyle(.secondary)
            }
            .frame(width: 92, height: 82)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("quick-\(action.rawValue)")
    }

    private func save() async throws {
        let normalized = repeats.trimmed.map { normalizedRepeat($0) }
        if let normalized, normalized == nil {
            throw OriError(message: "Repeat must look like daily, weekdays, weekly mon,thu, monthly, yearly, or 3 days.")
        }
        var start = from
        var due = by
        if let s = start, let d = due, s > d { throw OriError(message: "Start must be on or before Do by.") }
        let repeating = normalized ?? nil
        if start == nil, due == nil, repeating != nil {
            start = CalendarDate.today
            due = start
        }
        var patch: TodoPatch = ["schedule": Schedule(from: start, by: due, repeats: repeating, note: note.trimmed).patch]
        if todos.count == 1, reminderChanged {
            patch["reminder"] = reminder.map { .object(["at": .string(CalendarDate.iso($0))]) } ?? .null
        }
        try await apply(patch)
    }
}

/// Repeat (SCH-02): a choice, or custom text such as `weekly mon,thu` or `3 days`.
private struct RepeatEditor: View {
    @Binding var repeats: String
    private static let choices = ["", "daily", "weekdays", "weekly", "monthly", "yearly"]
    @State private var custom: Bool

    init(repeats: Binding<String>) {
        _repeats = repeats
        _custom = State(initialValue: !repeats.wrappedValue.isEmpty && !Self.choices.contains(repeats.wrappedValue))
    }

    var body: some View {
        Form {
            Section {
                ForEach(Self.choices, id: \.self) { choice in
                    Button {
                        repeats = choice
                        custom = false
                    } label: {
                        HStack {
                            Text(choice.isEmpty ? "Never" : choice.capitalized).foregroundStyle(.primary)
                            Spacer()
                            if !custom, repeats == choice { Image(systemName: "checkmark").foregroundStyle(.tint) }
                        }
                    }
                }
                Button { custom = true } label: {
                    HStack {
                        Text("Custom").foregroundStyle(.primary)
                        Spacer()
                        if custom { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
            }
            if custom {
                Section {
                    TextField("weekly mon,thu, 3 days, 2 weeks…", text: $repeats)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Custom Repeat")
                }
            }
        }
        .navigationTitle("Repeat")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct NoteEditor: View {
    @Binding var note: String

    var body: some View {
        Form {
            Section { TextField("Note", text: $note, axis: .vertical).lineLimit(1 ... 4) }
        }
        .navigationTitle("Note")
        .navigationBarTitleDisplayMode(.inline)
    }
}
