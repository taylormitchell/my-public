import SwiftUI

/// More…: every command for the item, grouped and searchable (CMD-02, ORI-67), with current values as hints. Delete stays last.
struct CommandSheet: View {
    var body: some View {
        NavigationStack {
            List {
                Section("Todo") {
                    command("This Weekend", "sofa")
                    command("Next Week", "calendar.badge.clock")
                    command("Reminder…", "bell")
                    command("Block Time…", "calendar.badge.plus")
                    command("Link Event…", "link")
                    command("Blocked…", "nosign", value: "Waiting on subtask")
                    command("Unblock", "lock.open")
                    command("Complete", "checkmark.square")
                    command("Set Status…", "square.righthalf.filled", value: "In progress")
                    command("Add Comment…", "text.bubble")
                }
                Section("Organize") {
                    command("Add To…", "plus.rectangle.on.folder")
                    command("Move Up", "arrow.up")
                    command("Move Down", "arrow.down")
                    command("Indent", "increase.indent")
                    command("Move and Leave Link…", "arrow.turn.up.right")
                    command("Add to Favourites", "star")
                }
                Section("Clipboard") {
                    command("Cut", "scissors")
                    command("Copy Text", "doc.on.clipboard")
                    command("Copy as Link", "link")
                }
                Section("Add") {
                    command("Add Inside", "plus")
                    command("Add File…", "doc.badge.plus")
                    command("New Database…", "cylinder.split.1x2")
                    command("Add Field…", "plus.circle")
                }
                Section("View") {
                    command("View As", "rectangle.grid.1x2", value: "Document")
                    command("Group By", "square.stack.3d.up", value: "None")
                    command("Expand by Layer", "chevron.down.2")
                    command("Filter…", "line.3.horizontal.decrease.circle")
                    command("Show Hidden Items", "eye")
                    command("Save View as Query…", "magnifyingglass")
                }
                Section("Workspace") {
                    command("Reveal in Folder", "folder")
                    command("Run Migrations", "arrow.triangle.2.circlepath")
                    command("Workspace Settings", "gearshape")
                    command("Open Trash", "trash")
                    command("Help", "questionmark.circle")
                }
                Section {
                    Button(role: .destructive) {} label: { Label("Delete", systemImage: "trash") }
                }
            }
            .navigationTitle("Try Claude Max")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: .constant(""), placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Commands")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") {} }
            }
        }
    }

    private func command(_ title: String, _ symbol: String, value: String? = nil) -> some View {
        Button {} label: {
            LabeledContent {
                if let value { Text(value).foregroundStyle(.secondary).lineLimit(1) }
            } label: {
                Label { Text(title) } icon: { Image(systemName: symbol).foregroundStyle(Color.accentColor) }
            }
        }
        .foregroundStyle(.primary)
    }
}

/// Message Agent… (AGT-11, AGT-06): choose the session or a new one, write, Send.
struct MessageAgentSheet: View {
    @State private var text = "Is the plan renewing on Dec 1? Summarize this month's usage against the Pro limits."
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("To") {
                    Menu {
                        Picker("Session", selection: .constant("dependency")) {
                            Label("Claude Max subtask dependency", systemImage: "circle.fill").tag("dependency")
                            Label("Claude Max trial and model migration", systemImage: "circle").tag("migration")
                        }
                        Button {} label: { Label("New Session", systemImage: "plus") }
                        Button {} label: { Label("Other Session…", systemImage: "magnifyingglass") }
                    } label: {
                        HStack(spacing: 12) {
                            FieldIcon(symbol: "sparkles", color: .purple)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Claude Max subtask dependency").foregroundStyle(.primary).lineLimit(1)
                                HStack(spacing: 5) {
                                    Circle().fill(.blue).frame(width: 7, height: 7)
                                    Text("Idle")
                                }
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                        }
                    }
                    .tint(.primary)
                    Button {} label: { Label("Open in OpenCode", systemImage: "arrow.up.forward.app") }
                }
                Section {
                    TextField("Message this session…", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                        .focused($focused)
                }
            }
            .navigationTitle("Message Agent")
            .routeSubtitle(["Try Claude Max"])
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                ToolbarItem(placement: .confirmationAction) {
                    Button {} label: { Label("Send", systemImage: "arrow.up") }.buttonStyle(.borderedProminent)
                }
            }
            .task {
                try? await Task.sleep(for: .milliseconds(700))
                focused = true
            }
        }
    }
}

/// Move To… (PLC-04): containers to search, recent ones first, each with its parent path. A tap moves.
struct MoveSheet: View {
    var body: some View {
        NavigationStack {
            List {
                Section("Recent") {
                    ForEach(Fixtures.recentContainers) { MockRow(entry: $0, disclosure: false) }
                }
                Section("Containers") {
                    ForEach(Fixtures.containers) { MockRow(entry: $0, disclosure: false) }
                }
            }
            .navigationTitle("Move To")
            .routeSubtitle(["Fix drawer under sink"])
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: .constant(""), placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Containers")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
            }
        }
    }
}

/// Filter (VIS-05, QRY-05): each facet is Any, Only or Hide, with how many entries it matches. Applies on Apply.
struct FilterSheet: View {
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    facet("Done", nil, "Hide")
                    facet("Closed", nil, "Hide")
                    facet("Backlog", nil, "Hide")
                    facet("Completed", nil, "Hide")
                } header: {
                    Text("Active")
                } footer: {
                    Text("Only shows matching items. Hide removes them.")
                }
                Section("Status") { facet("Ready", 3, "Any") }
                Section("Type") { facet("Todo", 3, "Any") }
                Section("Properties") {
                    facet("Actionable", 3, "Any")
                    facet("Has Schedule", 3, "Any")
                    facet("Scheduled Later", 0, "Any")
                    facet("Due Today or Earlier", 3, "Any")
                }
                Section {
                    Button("Reset Filter") {}
                }
            }
            .navigationTitle("Filter")
            .routeSubtitle(["today"])
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: .constant(""), placement: .navigationBarDrawer(displayMode: .always), prompt: "Filter facets")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                ToolbarItem(placement: .confirmationAction) { Button("Apply") {}.fontWeight(.semibold) }
            }
        }
    }

    private func facet(_ title: String, _ count: Int?, _ value: String) -> some View {
        HStack {
            Text(title)
            if let count { Text("\(count)").foregroundStyle(.secondary) }
            Spacer()
            Picker(title, selection: .constant(value)) {
                ForEach(["Any", "Only", "Hide"], id: \.self) { Text($0) }
            }
            .pickerStyle(.segmented)
            .frame(width: 168)
        }
    }
}

/// New Query (QRY-09, NEW-03): name, expression, sort and grouping, where it is saved, and a live preview of what it finds.
struct NewQuerySheet: View {
    @State private var name = "ready-todos"
    @State private var expression = "type:todo status:ready due<=today"

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                }
                Section {
                    TextField("Query", text: $expression, axis: .vertical).font(.body.monospaced())
                } header: {
                    Text("Query")
                } footer: {
                    Text("Fields like type, status, due, tag and assignee; for example due<=today.")
                }
                Section {
                    Picker("Sort By", selection: .constant("Due")) {
                        ForEach(["None", "Due", "Created", "Title"], id: \.self) { Text($0) }
                    }
                    Picker("Group By", selection: .constant("None")) {
                        ForEach(["None", "Attention", "Status", "Type", "Parent"], id: \.self) { Text($0) }
                    }
                    NavigationLink(value: "Save In") { LabeledContent("Save In", value: "views") }
                }
                Section("Preview · 6 Results") {
                    ForEach(Fixtures.today.groups[0].entries.prefix(4)) { MockRow(entry: $0, disclosure: false) }
                }
            }
            .navigationTitle("New Query")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                ToolbarItem(placement: .confirmationAction) { Button("Create") {}.fontWeight(.semibold) }
            }
        }
    }
}
