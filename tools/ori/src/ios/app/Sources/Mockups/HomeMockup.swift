import SwiftUI

/// Home: what the web's sidebar drawer holds (NAV-13, WSP-04, ORG-06), as the stack's root list. Search sits under the title; New and Quick note in the bottom toolbar.
struct HomeMockup: View {
    var body: some View {
        NavigationStack {
            List {
                Section("Favourites") {
                    ForEach(Fixtures.favourites.indices, id: \.self) { index in
                        let favourite = Fixtures.favourites[index]
                        NavigationLink(value: favourite.title) {
                            Label {
                                Text(favourite.title)
                            } icon: {
                                if favourite.icon.isEmpty {
                                    Image(systemName: "folder").foregroundStyle(.tint)
                                } else {
                                    Image(systemName: favourite.icon).foregroundStyle(.yellow)
                                }
                            }
                        }
                        .contextMenu {
                            Button(role: .destructive) {} label: { Label("Remove from Favourites", systemImage: "star.slash") }
                        }
                    }
                }
                Section("Workspace") {
                    NavigationLink(value: "my") {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("my")
                                Text("my-pc").font(.subheadline).foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "externaldrive.fill").foregroundStyle(.tint)
                        }
                    }
                    NavigationLink(value: "trash") {
                        Label { Text("Trash") } icon: { Image(systemName: "trash").foregroundStyle(.tint) }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Ori")
            .searchable(text: .constant(""), placement: .navigationBarDrawer(displayMode: .always), prompt: "Search items and commands")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button {} label: { Label("Edit Favourites", systemImage: "pencil") }
                        Button {} label: { Label("Workspace Settings", systemImage: "gearshape") }
                        Button {} label: { Label("Help", systemImage: "questionmark.circle") }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
                ToolbarItemGroup(placement: .bottomBar) {
                    Spacer()
                    NewItemButton()
                    Button {} label: { Label("Quick Note", systemImage: "square.and.pencil") }
                }
            }
        }
    }
}
