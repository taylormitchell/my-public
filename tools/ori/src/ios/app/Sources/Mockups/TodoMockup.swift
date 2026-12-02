import SwiftUI

/// An opened todo (VW-05): glyph and title, a summary of its fields that opens Details, its entries, the filtered row, and Comments (expanded when `comments`). `field` presents Details, pushed to that field's editor when not empty (`Schedule/Reminder` pushes two).
struct TodoMockup: View {
    var field: String? = nil
    var comments = false
    @State private var showsDetails = false

    private let todo = MockEntry.todo("Try Claude Max", .blocked)
    private let children: [MockEntry] = [
        .todo("Continue on Claude Max plan?", .scheduled, summary: [("clock", "Starts Monday, Dec 1"), ("bell", "Remind Dec 1, 9:00 AM")]),
    ]

    var body: some View {
        MockStack(back: ["Ori", "my", "areas", "dev"]) {
            List {
                header.listRowSeparator(.hidden)
                ForEach(children) { MockRow(entry: $0).mockRowActions($0) }
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 16))
                FilteredRow(count: 1).listRowSeparator(.hidden)
                HStack(spacing: 12) {
                    Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 28)
                    Text("Comments").fontWeight(.semibold)
                    Text("4").foregroundStyle(.secondary)
                    Spacer()
                    Disclosure(open: comments)
                }
                .padding(.top, 12)
                .listRowSeparator(.hidden)
                if comments {
                    Group {
                        Button {} label: {
                            HStack(spacing: 12) {
                                Image(systemName: "plus").frame(width: 28)
                                Text("Add a Comment")
                            }
                        }
                        ForEach(Fixtures.comments) { CommentRow(comment: $0) }
                        Text("Show 1 Older").font(.subheadline).foregroundStyle(.tint).padding(.leading, 40)
                    }
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 16))
                }
            }
            .listStyle(.plain)
            .inlineTitle(todo.title, route: ["my", "areas", "dev"])
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { showsDetails = true } label: { Label("Details", systemImage: "info.circle") }
                    Menu {
                        RowMenu(entry: todo)
                        Menu { ViewOptionsItems() } label: { Label("View Options", systemImage: "eye") }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
                ToolbarItemGroup(placement: .bottomBar) {
                    Spacer()
                    NewItemButton()
                }
            }
        }
        .sheet(isPresented: $showsDetails) {
            DetailsSheet(field: field ?? "")
                .presentationDetents(field?.isEmpty == false ? [.large] : [.fraction(0.75), .large])
        }
        .task {
            guard field != nil else { return }
            try? await Task.sleep(for: .milliseconds(400))
            showsDetails = true
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                GlyphMenu(title: todo.title, state: .blocked, status: .active, size: 28, dims: false)
                FlowLayout {
                    Chip(symbol: "square.righthalf.filled", text: "In progress")
                    Chip(symbol: "calendar", text: "Do by Dec 1")
                    Chip(symbol: "nosign", text: "Blocked by Continue on Claude Max plan?", tint: .orange)
                    Chip(symbol: "", text: "Claude Max subtask dependency · Idle", dot: .blue)
                }
            }
            Text("Trial Claude Max for November to see whether the higher limits change how I use agents. Decide before it renews.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(2)
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .onTapGesture { showsDetails = true }
    }
}

/// Details: the todo's fields as a form (DIS-09, TDO-05 to TDO-10). A row opens its editor, a swipe clears it, Add Field adds one (PA-50).
struct DetailsSheet: View {
    @State private var path: [String]

    init(field: String) {
        _path = State(initialValue: field.split(separator: "/").map(String.init))
    }

    var body: some View {
        NavigationStack(path: $path) {
            Form {
                Section {
                    Picker(selection: .constant(TodoState.active)) {
                        ForEach(TodoState.settable, id: \.self) { Label($0.label, systemImage: $0.symbol).tag($0) }
                    } label: {
                        Label { Text("Status") } icon: { FieldIcon(symbol: "square.righthalf.filled", color: .blue) }
                    }
                    NavigationLink(value: "Description") {
                        field("Description", "text.alignleft", .gray, "Trial Claude Max for November to see whether the higher limits change how I use agents. Decide before it renews.")
                    }
                    .swipeActions { clear }
                }
                Section {
                    NavigationLink(value: "Schedule") {
                        LabeledContent {
                            Text("Do by Dec 1")
                        } label: {
                            Label { Text("Schedule") } icon: { FieldIcon(symbol: "calendar", color: .red) }
                        }
                    }
                    .swipeActions { clear }
                    NavigationLink(value: "Blocked") {
                        field("Blocked", "nosign", .orange, "Waiting on subtask: Continue on Claude Max plan?")
                    }
                    .swipeActions { clear }
                }
                Section("Assignee") {
                    HStack(spacing: 12) {
                        FieldIcon(symbol: "sparkles", color: .purple)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Claude Max subtask dependency").lineLimit(1)
                            HStack(spacing: 5) {
                                Circle().fill(.blue).frame(width: 7, height: 7)
                                Text("Idle")
                            }
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "arrow.up.forward.app").foregroundStyle(.tint)
                    }
                    .contextMenu {
                        Button {} label: { Label("Open in OpenCode", systemImage: "arrow.up.forward.app") }
                        Button {} label: { Label("Message Agent…", systemImage: "bubble.left.and.text.bubble.right") }
                        Button {} label: { Label("Copy Link", systemImage: "link") }
                        Section {
                            Button {} label: { Label("Assign Agent…", systemImage: "person.crop.circle.badge.plus") }
                            Button {} label: { Label("Start Agent…", systemImage: "play") }
                            Button {} label: { Label("Link Agent Session…", systemImage: "link.badge.plus") }
                            Button {} label: { Label("Session Details…", systemImage: "info.circle") }
                        }
                        Button(role: .destructive) {} label: { Label("Clear Assignee", systemImage: "xmark") }
                    }
                    .swipeActions { clear }
                    Button {} label: { Label("Message Agent…", systemImage: "bubble.left.and.text.bubble.right") }
                }
                Section {
                    Menu {
                        Button {} label: { Label("Reminder", systemImage: "bell") }
                        Button {} label: { Label("URL", systemImage: "link") }
                        Button {} label: { Label("Links", systemImage: "link.badge.plus") }
                        Button {} label: { Label("Next Action", systemImage: "arrow.forward.circle") }
                        Button {} label: { Label("Review Ask", systemImage: "person.fill.questionmark") }
                    } label: {
                        Label("Add Field", systemImage: "plus.circle.fill")
                    }
                }
            }
            .navigationTitle("Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") {} }
            }
            .navigationDestination(for: String.self) { field in
                switch field {
                case "Schedule": ScheduleEditor()
                case "Blocked": BlockedEditor()
                case "Reminder": ReminderEditor()
                case "Description": DescriptionEditor()
                default: Text(field)
                }
            }
        }
    }

    private var clear: some View {
        Button(role: .destructive) {} label: { Label("Clear", systemImage: "xmark") }
    }

    private func field(_ title: String, _ symbol: String, _ color: Color, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            FieldIcon(symbol: symbol, color: color)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
            }
        }
    }
}

/// Schedule (SCH-01 to SCH-05): quick choices, a date, start and do-by split, repeat, reminder and note. Applies on Save (CMD-05).
struct ScheduleEditor: View {
    @State private var date = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 1)) ?? .now
    @State private var split = false

    var body: some View {
        Form {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        quick("Today", "Mon", "sun.max.fill", .yellow)
                        quick("Tomorrow", "Tue", "sunrise.fill", .orange)
                        quick("Weekend", "by Nov 29", "sofa.fill", .teal)
                        quick("Next Week", "by Dec 6", "calendar", .red)
                        quick("Later", "", "moon.zzz.fill", .indigo)
                    }
                    .padding(.horizontal, 16)
                }
                .listRowInsets(EdgeInsets(top: 12, leading: 0, bottom: 12, trailing: 0))
                .listRowBackground(Color.clear)
            }
            Section {
                DatePicker("Do by", selection: $date, displayedComponents: .date).datePickerStyle(.graphical)
                Toggle("Split into Start and Do-by Dates", isOn: $split)
            }
            Section {
                NavigationLink(value: "Repeat") {
                    LabeledContent { Text("Never") } label: { Label { Text("Repeat") } icon: { FieldIcon(symbol: "repeat", color: .gray) } }
                }
                NavigationLink(value: "Reminder") {
                    LabeledContent { Text("None") } label: { Label { Text("Reminder") } icon: { FieldIcon(symbol: "bell.fill", color: .orange) } }
                }
                NavigationLink(value: "Note") {
                    LabeledContent { Text("Add") } label: { Label { Text("Note") } icon: { FieldIcon(symbol: "pencil", color: .gray) } }
                }
            }
            Section {
                Button("Clear Schedule", role: .destructive) {}
            }
        }
        .navigationTitle("Schedule")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
        }
    }

    private func quick(_ title: String, _ hint: String, _ symbol: String, _ color: Color) -> some View {
        Button {} label: {
            VStack(spacing: 4) {
                Image(systemName: symbol).font(.title3).foregroundStyle(color)
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                Text(hint.isEmpty ? " " : hint).font(.caption).foregroundStyle(.secondary)
            }
            .frame(width: 92, height: 82)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// Blocked (TDO-09): why, and the todo it waits on. Applies on Save; Unblock clears both.
struct BlockedEditor: View {
    @State private var reason = "Waiting on subtask: Continue on Claude Max plan?"

    var body: some View {
        Form {
            Section("Reason") {
                TextField("Why is this blocked?", text: $reason, axis: .vertical).lineLimit(3 ... 6)
            }
            Section("Blocker") {
                NavigationLink(value: "Blocker") {
                    MockRow(entry: .todo("Continue on Claude Max plan?", .scheduled, location: "areas › dev › try-claude-max"), disclosure: false)
                }
            }
            Section {
                Button("Unblock", role: .destructive) {}
            }
        }
        .navigationTitle("Blocked")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
        }
    }
}

/// Reminder (SCH-05): one date and time.
struct ReminderEditor: View {
    @State private var date = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 9)) ?? .now

    var body: some View {
        Form {
            Section {
                DatePicker("Remind At", selection: $date).datePickerStyle(.graphical)
            }
            Section {
                Button("Clear Reminder", role: .destructive) {}
            }
        }
        .navigationTitle("Reminder")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
        }
    }
}

/// Description (TDO-06): Markdown text, edited in full.
struct DescriptionEditor: View {
    @State private var text = """
        Trial Claude Max for November to see whether the higher limits change how I use agents. Decide before it renews.

        - Compare weekly usage against the Pro limits
        - Note which jobs moved to Sonnet
        """
    @FocusState private var focused: Bool

    var body: some View {
        Form {
            Section {
                TextField("Description", text: $text, axis: .vertical)
                    .lineLimit(8 ... 20)
                    .focused($focused)
            } footer: {
                Text("Markdown")
            }
        }
        .navigationTitle("Description")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
        }
        .task {
            try? await Task.sleep(for: .milliseconds(700))
            focused = true
        }
    }
}
