import SwiftUI

/// Help (CMD-07): the gestures, then the commands that work here with what each does. Searchable.
struct OriHelpSheet: View {
    private struct Entry: Identifiable {
        let symbol: String
        let title: String
        let detail: String
        var id: String { title }
    }

    private static let gestures = [
        Entry(symbol: "hand.tap", title: "Tap a Row", detail: "Opens it. Edit is in its actions: press and hold."),
        Entry(symbol: "square", title: "Tap a Todo’s Box", detail: "Completes or reopens it. Press and hold to choose a status."),
        Entry(symbol: "ellipsis.circle", title: "Press and Hold a Row", detail: "Its commands; More… lists all of them."),
        Entry(symbol: "hand.draw", title: "Swipe a Row", detail: "Right for Today; left for Schedule, Move and Delete."),
        Entry(symbol: "chevron.right", title: "Tap a Chevron", detail: "Expands the row in place."),
        Entry(symbol: "plus", title: "Tap +", detail: "Starts a new text item at the top. Press and hold to pick a type."),
        Entry(symbol: "checkmark.circle", title: "Select", detail: "Pick several rows, then act on them from the toolbar."),
        Entry(symbol: "iphone.radiowaves.left.and.right", title: "Shake", detail: "Undoes your last change, or redoes what you undid. Undo and Redo are also at the top of ···."),
    ]

    private static let commands = [
        Entry(symbol: "externaldrive", title: "Go to Workspace Root", detail: "Opens the root folder."),
        Entry(symbol: "square.and.pencil", title: "Quick Note", detail: "Creates a dated note in the notes folder and opens it."),
        Entry(symbol: "line.3.horizontal.decrease.circle", title: "New Query", detail: "Saves a search as a view."),
        Entry(symbol: "rectangle.grid.1x2", title: "View As", detail: "Lists the entries as a document, a list, cards or icons."),
        Entry(symbol: "square.stack.3d.up", title: "Group By", detail: "Groups entries by attention, agent state, status, type or parent."),
        Entry(symbol: "eye", title: "Show Hidden Items", detail: "Shows what the workspace’s hidden setting hides."),
        Entry(symbol: "trash", title: "Open Trash", detail: "Lists removed items to restore or delete permanently."),
    ]

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        NavigationStack {
            List {
                section("Gestures", Self.gestures)
                section("Commands Available Here", Self.commands)
            }
            .navigationTitle("Help")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Help")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.large])
    }

    @ViewBuilder private func section(_ title: String, _ entries: [Entry]) -> some View {
        let shown = entries.filter { query.isEmpty || "\($0.title) \($0.detail)".localizedCaseInsensitiveContains(query) }
        if !shown.isEmpty {
            Section(title) {
                ForEach(shown) { entry in
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.title)
                            Text(entry.detail).font(.subheadline).foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: entry.symbol).foregroundStyle(.tint)
                    }
                }
            }
        }
    }
}
