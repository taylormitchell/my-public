import SwiftUI

/// One search for items and commands (VIS-08, CMD-06, PA-22): Recent and suggested commands while empty, then Commands and Items.
struct SearchMockup: View {
    @State var query: String
    @State private var active = false

    var body: some View {
        NavigationStack {
            List {
                if query.isEmpty {
                    Section("Recent") {
                        ForEach(Fixtures.recents) { MockRow(entry: $0, disclosure: false) }
                    }
                    Section("Commands") {
                        command("Quick Note", "square.and.pencil")
                        command("New Query", "line.3.horizontal.decrease.circle")
                        command("Go to Workspace Root", "externaldrive")
                        command("Open Trash", "trash")
                        command("Undo", "arrow.uturn.backward")
                    }
                } else {
                    Section("Items") {
                        ForEach(Fixtures.claudeResults) { MockRow(entry: $0, disclosure: false) }
                    }
                }
            }
            .listStyle(.plain)
            .navigationTitle("Ori")
            .searchable(text: $query, isPresented: $active, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search items and commands")
            .task {
                try? await Task.sleep(for: .milliseconds(500))
                active = true
            }
        }
    }

    private func command(_ title: String, _ symbol: String) -> some View {
        Label { Text(title) } icon: { Image(systemName: symbol).foregroundStyle(.tint).frame(width: 28) }
    }
}
