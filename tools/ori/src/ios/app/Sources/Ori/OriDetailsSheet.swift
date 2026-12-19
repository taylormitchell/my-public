import SwiftUI

/// Where Details has pushed to: a field's editor.
enum DetailsRoute: Hashable {
    case field(TodoField)
}

/// A todo's fields as a form. A row opens its editor, a swipe clears it, Add Field adds one (PA-50). Editors apply on Save and Back discards.
struct OriDetailsSheet: View {
    let path: String
    /// Where the page was reached through a symlink or query, which adds the Location link to where the todo lives.
    let via: String?
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var presenter: OriPresenter
    @EnvironmentObject private var nav: OriNav
    @State private var detail: TodoDetail?
    @State private var route: [DetailsRoute] = []
    @State private var pending: [DetailsRoute]
    @State private var failure: String?
    @State private var messaging = false
    @State private var assigning = false
    @State private var starting: PluginCommandSpec?
    @State private var linksOpen = false
    @State private var openValues: Set<TodoField> = []

    /// The fields that collapse to one line and open to their full text (DIS-12), as `ori_view::collapse` names them. Like the Mac app (PA-63 in `src/desktop/src/view.rs`), it shows the chevron whenever the field has a value.
    private static let collapsing: Set<TodoField> = [.description, .next, .review]

    /// `field` is a field name, or two joined by `/` (`schedule/reminder`) to push both, once the form has loaded.
    init(path: String, field: String?, via: String? = nil) {
        self.path = path
        self.via = via
        _pending = State(initialValue: (field ?? "").split(separator: "/").compactMap { TodoField(rawValue: String($0)).map(DetailsRoute.field) })
    }

    var body: some View {
        NavigationStack(path: $route) {
            Group {
                if let detail {
                    form(detail)
                } else if let failure {
                    ContentUnavailableView("Could Not Load", systemImage: "exclamationmark.triangle", description: Text(failure))
                } else {
                    ProgressView()
                }
            }
            .navigationTitle("Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { presenter.sheet = nil }.fontWeight(.semibold) }
            }
            .navigationDestination(for: DetailsRoute.self) { route in
                if let detail { editor(route, detail) }
            }
        }
        .presentationDetents(route.isEmpty && pending.isEmpty ? [.fraction(0.75), .large] : [.large])
        .task(id: store.listings[path]?.directory) { await load() }
        .onChange(of: store.liveRevision) { Task { await load() } }
        .onAppear { store.show(path) }
        .onDisappear { store.hide(path) }
        .sheet(isPresented: $messaging) { OriMessageAssigneeSheet(paths: [path]).environmentObject(store) }
        .sheet(item: $starting) { command in OriPluginCommandSheet(id: command.id, paths: [path]).environmentObject(store).environmentObject(nav) }
        .sheet(isPresented: $assigning) { OriAssignSheet(paths: [path]).environmentObject(store) }
    }

    private func load() async {
        do {
            detail = try await store.api.todo(path)
            if let at = detail?.item.frontmatter["reminder"]?["at"]?.string, let date = CalendarDate.instant(at), date > Date() { ReminderNotifications.shared.askPermission() }
            failure = nil
            if !pending.isEmpty {
                route = pending
                pending = []
            }
        } catch where !error.isCancellation {
            failure = error.localizedDescription
        } catch {}
    }

    /// Writes a patch to the todo, then reads it again.
    private func apply(_ patch: TodoPatch) async throws {
        try await store.api.updateTodos([path], patch)
        await load()
        await store.refresh()
    }

    // MARK: The form

    private func form(_ todo: TodoDetail) -> some View {
        Form {
            if via != nil {
                Section {
                    Button { presenter.sheet = nil; nav.openPage(path) } label: {
                        LabeledContent("Location") { Text(store.locationLabel(of: path)).foregroundStyle(.tint) }
                    }
                    .accessibilityIdentifier("details-location")
                }
            }
            Section {
                Picker(selection: Binding(
                    get: { TodoField.status(of: todo.item) },
                    set: { status in Task { await store.choose(status, for: todo.item); await load() } }
                )) {
                    ForEach(TodoState.settable, id: \.self) { Label($0.label, systemImage: $0.symbol).tag($0) }
                } label: {
                    Label { Text("Status") } icon: { FieldBadge(symbol: TodoField.status.symbol, color: TodoField.status.color) }
                }
                .accessibilityIdentifier("details-status")
                row(.description, todo)
            }
            let shown = [TodoField.schedule, .reminder, .blocked, .review, .next, .url, .links].filter { $0.value(of: todo) != nil }
            if !shown.isEmpty {
                Section { ForEach(shown, id: \.self) { row($0, todo) } }
            }
            if let assignee = todo.assignee { assigneeSection(assignee) }
            Section {
                let missing = TodoField.addable.filter { $0.value(of: todo) == nil }
                if !missing.isEmpty {
                    Menu {
                        ForEach(missing, id: \.self) { field in
                            Button { route.append(.field(field)) } label: { Label(field.title, systemImage: field.symbol) }
                        }
                    } label: {
                        Label("Add Field", systemImage: "plus.circle.fill")
                    }
                    .accessibilityIdentifier("add-field")
                }
                if todo.assignee == nil {
                    Button { assigning = true } label: { Label("Assign…", systemImage: "person.crop.circle.badge.plus") }
                        .accessibilityIdentifier("details-assign")
                    ForEach(store.pluginCommands.values.filter(\.startsFromTodo).sorted { $0.id < $1.id }) { command in
                        Button { starting = command } label: { Label(command.name, systemImage: "sparkles") }
                    }
                }
            }
        }
    }

    @ViewBuilder private func row(_ field: TodoField, _ todo: TodoDetail) -> some View {
        if field == .links {
            linksRow(todo)
        } else if let value = field.value(of: todo) {
            NavigationLink(value: DetailsRoute.field(field)) {
                if field == .schedule || field == .reminder {
                    LabeledContent {
                        Text(value)
                    } label: {
                        Label { Text(field.title) } icon: { FieldBadge(symbol: field.symbol, color: field.color) }
                    }
                } else {
                    HStack(alignment: .top, spacing: 12) {
                        FieldBadge(symbol: field.symbol, color: field.color)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(field.title)
                            Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(collapses(field) ? (openValues.contains(field) ? nil : 1) : 3)
                        }
                        if collapses(field) {
                            Spacer(minLength: 0)
                            Button {
                                if openValues.contains(field) { openValues.remove(field) } else { openValues.insert(field) }
                            } label: {
                                Image(systemName: "chevron.right").rotationEffect(.degrees(openValues.contains(field) ? 90 : 0)).foregroundStyle(.secondary).frame(width: 28, height: 28)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel("\(openValues.contains(field) ? "Collapse" : "Expand") \(field.title)")
                            .accessibilityIdentifier("details-\(field.rawValue)-toggle")
                        }
                    }
                }
            }
            .accessibilityIdentifier("details-\(field.rawValue)")
            .swipeActions {
                if let clearing = field.clearing {
                    Button(role: .destructive) { clear(clearing) } label: { Label("Clear", systemImage: "xmark") }
                }
            }
        }
    }

    private func collapses(_ field: TodoField) -> Bool { Self.collapsing.contains(field) }

    /// The Links field: a collapsed line of titles, and one tappable row per link when open.
    private func linksRow(_ todo: TodoDetail) -> some View {
        DisclosureGroup(isExpanded: $linksOpen) {
            ForEach(todo.fieldLinks, id: \.link) { link in
                Button { if let url = URL(string: link.open) { UIApplication.shared.open(url) } } label: {
                    Text(link.label).foregroundStyle(link.open.isEmpty ? Color.primary : Color.accentColor)
                }
                .disabled(link.open.isEmpty)
            }
            NavigationLink(value: DetailsRoute.field(.links)) { Label("Edit links", systemImage: "pencil") }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                FieldBadge(symbol: TodoField.links.symbol, color: TodoField.links.color)
                VStack(alignment: .leading, spacing: 2) {
                    Text(TodoField.links.title)
                    if !linksOpen {
                        Text(todo.fieldLinks.map(\.label).joined(separator: ", ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
        }
        .accessibilityIdentifier("details-links")
        .swipeActions {
            if let clearing = TodoField.links.clearing {
                Button(role: .destructive) { clear(clearing) } label: { Label("Clear", systemImage: "xmark") }
            }
        }
    }

    private func clear(_ patch: TodoPatch) {
        Task {
            do { try await apply(patch) } catch where !error.isCancellation { store.banner = error.localizedDescription }
        }
    }

    // MARK: Assignee

    private func assigneeSection(_ assignee: OriAssigneeDetail) -> some View {
        Section("Assignee") {
            Button { open(assignee) } label: {
                HStack(spacing: 12) {
                    FieldBadge(symbol: TodoField.assignee.symbol, color: TodoField.assignee.color)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(assignee.label).foregroundStyle(.primary).lineLimit(1)
                        HStack(spacing: 5) {
                            Circle().fill(sessionColor(assignee.state)).frame(width: 7, height: 7)
                            Text(assignee.stateLabel)
                        }
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "arrow.up.forward.app").foregroundStyle(.tint)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("details-assignee")
            .contextMenu {
                Button { open(assignee) } label: { Label("Open", systemImage: "arrow.up.forward.app") }
                Button { messaging = true } label: { Label("Message assignee…", systemImage: "bubble.left.and.text.bubble.right") }
                Button { UIPasteboard.general.string = assignee.uri } label: { Label("Copy Link", systemImage: "link") }
                Button(role: .destructive) { clear(["assignee": .null]) } label: { Label("Clear Assignee", systemImage: "xmark") }
            }
            .swipeActions {
                Button(role: .destructive) { clear(["assignee": .null]) } label: { Label("Clear", systemImage: "xmark") }
            }
            Button { messaging = true } label: { Label("Message assignee…", systemImage: "bubble.left.and.text.bubble.right") }
                .accessibilityIdentifier("details-message-agent")
        }
    }

    private func open(_ assignee: OriAssigneeDetail) {
        if let url = URL(string: assignee.details?.open ?? assignee.uri) { UIApplication.shared.open(url) }
    }

    // MARK: Editors

    @ViewBuilder private func editor(_ route: DetailsRoute, _ todo: TodoDetail) -> some View {
        switch route {
        case .field(let field):
            switch field {
            case .schedule:
                ScheduleForm(
                    todos: [todo],
                    apply: apply,
                    quick: { action in
                        try await store.api.scheduleTodos([path], action)
                        await load()
                        await store.refresh()
                    }
                )
            case .reminder:
                ReminderForm(initial: todo.item.frontmatter["reminder"]?["at"]?.string.flatMap(CalendarDate.instant)) { date in
                    try await apply(["reminder": date.map { .object(["at": .string(CalendarDate.iso($0))]) } ?? .null])
                }
            case .blocked:
                BlockedForm(todo: todo) { try await apply(["blocked": $0]) }
            case .description:
                TextFieldEditor(field: .description, initial: field.value(of: todo) ?? "") { try await apply(["description": $0.map(PatchValue.string) ?? .null]) }
            case .review:
                TextFieldEditor(field: .review, initial: field.value(of: todo) ?? "") { text in
                    var ask: [String: PatchValue] = text.map { ["ask": .string($0)] } ?? [:]
                    if text != nil, let url = todo.item.frontmatter["review"]?["url"]?.string { ask["url"] = .string(url) }
                    try await apply(["review": ask.isEmpty ? .null : .object(ask)])
                }
            case .next:
                TextFieldEditor(field: .next, initial: field.value(of: todo) ?? "") { try await apply(["next": $0.map(PatchValue.string) ?? .null]) }
            case .url:
                TextFieldEditor(field: .url, initial: field.value(of: todo) ?? "") { try await apply(["url": $0.map(PatchValue.string) ?? .null]) }
            case .links:
                TextFieldEditor(field: .links, initial: field.editable(of: todo) ?? "") { text in
                    try await apply(["links": .strings((text ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })])
                }
            case .status, .assignee:
                EmptyView()
            }
        }
    }
}
