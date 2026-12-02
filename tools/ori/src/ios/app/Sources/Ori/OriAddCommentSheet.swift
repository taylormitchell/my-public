import SwiftUI

/// Add Comment (COM-06): the body, a tag, and what it is about. Saves on Add; a comment added here has no author.
struct OriAddCommentSheet: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var tag = ""
    @State private var about = ""
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Comment", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                        .focused($focused)
                        .accessibilityIdentifier("comment-text")
                }
                Section {
                    Picker(selection: $tag) {
                        Text("None").tag("")
                        Text("Decision").tag("decision")
                    } label: {
                        Label { Text("Tag") } icon: { FieldBadge(symbol: "tag.fill", color: .green) }
                    }
                    if !children.isEmpty {
                        Picker(selection: $about) {
                            Text("Nothing in Particular").tag("")
                            ForEach(children, id: \.name) { Text($0.label).tag($0.name) }
                        } label: {
                            Label { Text("About") } icon: { FieldBadge(symbol: "arrow.turn.down.right", color: .blue) }
                        }
                    }
                }
            }
            .errorFooter(error)
            .navigationTitle("Add Comment")
            .navigationSubtitle(store.label(of: path))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    SaveButton(title: "Add", disabled: text.trimmed == nil, error: $error) {
                        try await store.api.addComment(to: path, body: text.trimmingCharacters(in: .whitespacesAndNewlines), summary: nil, tag: tag.isEmpty ? nil : tag, about: about.isEmpty ? nil : about)
                        NotificationCenter.default.post(name: .oriCommentsChanged, object: nil)
                        await store.refresh()
                    }
                    .accessibilityIdentifier("comment-add")
                }
            }
            .task {
                try? await Task.sleep(for: .milliseconds(700))
                focused = true
            }
        }
        .presentationDetents([.medium])
        .task { await store.open(path) }
    }

    /// The directory's entries a comment can be about: its shown children that are not text items (COM-06).
    private var children: [(name: String, label: String)] {
        guard let listing = store.listings[path] else { return [] }
        let hidden = Set(listing.hiddenPaths)
        return listing.entries.filter { $0.rawText == nil && !hidden.contains($0.path) && $0.presentationKind != "text" && $0.presentationKind != "heading" }.map { ($0.name, $0.label) }
    }
}
