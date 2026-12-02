import SwiftUI

/// Workspace Settings (WSP-04): where new things go, and the OpenCode servers. Applies on Save.
struct SettingsSheet: View {
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Root", value: "my")
                    LabeledContent("Backend", value: "my-pc")
                }
                Section {
                    destination("Default", "drawer", "tray.fill", .gray)
                    destination("Todos", "drawer", "checkmark.square.fill", .blue)
                    destination("Saved Views", "views", "line.3.horizontal.decrease.circle.fill", .indigo)
                    destination("Notes", "drawer", "note.text", .orange)
                } header: {
                    Text("Destinations")
                } footer: {
                    Text("Where new items go when you create them from Home or search.")
                }
                Section("OpenCode Servers") {
                    Text("my-pc")
                    Button {} label: { Label("Add Server", systemImage: "plus") }
                }
            }
            .navigationTitle("Workspace Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
            }
        }
    }

    private func destination(_ title: String, _ folder: String, _ symbol: String, _ color: Color) -> some View {
        NavigationLink(value: title) {
            LabeledContent {
                Text(folder)
            } label: {
                Label { Text(title) } icon: { FieldIcon(symbol: symbol, color: color) }
            }
        }
    }
}

/// Help (CMD-07): the gestures, then the commands available on this page with what each does.
struct HelpSheet: View {
    var body: some View {
        NavigationStack {
            List {
                Section("Gestures") {
                    gesture("hand.tap", "Tap a row", "Opens it. A text item edits in place.")
                    gesture("square", "Tap a todo’s box", "Completes or reopens it. Press and hold to choose a status.")
                    gesture("ellipsis.circle", "Press and hold a row", "Its commands; More… lists all of them.")
                    gesture("hand.draw", "Swipe a row", "Right for Today; left for Schedule, Move and Remove.")
                    gesture("chevron.right", "Tap a chevron", "Expands the row in place.")
                    gesture("checkmark.circle", "Select", "Pick several rows, then act on them from the toolbar.")
                    gesture("arrow.up.arrow.down", "Press, hold and drag", "Moves a row; drag sideways to indent.")
                }
                Section("Commands Available Here") {
                    gesture("externaldrive", "Go to Workspace Root", "Opens the root folder.")
                    gesture("square.and.pencil", "Quick Note", "Creates a dated note in the notes folder and opens it.")
                    gesture("line.3.horizontal.decrease.circle", "New Query", "Saves a search as a view.")
                    gesture("chevron.down.2", "Expand by Layer", "Shows 1 to 9 layers of children.")
                    gesture("arrow.clockwise", "Refresh Index", "Rereads the workspace from disk.")
                    gesture("arrow.uturn.backward", "Undo", "Reverts the last change.")
                }
            }
            .navigationTitle("Help")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: .constant(""), placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Help")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") {} }
            }
        }
    }

    private func gesture(_ symbol: String, _ title: String, _ detail: String) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
            }
        } icon: {
            Image(systemName: symbol).foregroundStyle(.tint)
        }
    }
}

/// Trash (ORG-06, ORG-09): removed entries by day, each with where it came from and how it was removed. Swipe or press and hold to restore or delete.
struct TrashMockup: View {
    var body: some View {
        MockStack(back: ["Ori"]) {
            List {
                ForEach(Fixtures.trash, id: \.day) { day in
                    Section(day.day) {
                        ForEach(day.entries, id: \.entry.id) { item in
                            HStack(spacing: 12) {
                                MockGlyph(entry: item.entry, interactive: false)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.entry.title).lineLimit(1)
                                    Text(item.entry.location ?? "").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(item.time)
                                    Text(item.how)
                                }
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                            }
                            .swipeActions(edge: .leading) {
                                Button {} label: { Label("Restore", systemImage: "arrow.uturn.backward") }.tint(.green)
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {} label: { Label("Delete", systemImage: "trash") }
                            }
                            .contextMenu {
                                Button {} label: { Label("Restore", systemImage: "arrow.uturn.backward") }
                                Button {} label: { Label("Reveal Original Folder", systemImage: "folder") }
                                Button(role: .destructive) {} label: { Label("Delete Permanently", systemImage: "trash") }
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .inlineTitle("Trash", route: [])
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Select") {} }
            }
        }
    }
}
