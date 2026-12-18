import SwiftUI

/// Add Comment (COM-06): one field whose text is the comment, on the directory and about the entry it opened for. Saves on Add; a comment added here has no author.
struct OriAddCommentSheet: View {
    let path: String
    var about: String?
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                TextField("Add a comment…", text: $text, axis: .vertical)
                    .lineLimit(3 ... 10)
                    .focused($focused)
                    .accessibilityIdentifier("comment-text")
            }
            .errorFooter(error)
            .navigationTitle("Add Comment")
            .navigationSubtitle(about.map { store.listings[path]?.byPath[path.isEmpty ? $0 : "\(path)/\($0)"]?.label ?? $0 } ?? store.label(of: path))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    SaveButton(title: "Add", disabled: text.trimmed == nil, error: $error) {
                        try await store.api.addComment(to: path, body: text.trimmingCharacters(in: .whitespacesAndNewlines), summary: nil, tag: nil, about: about)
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
}
