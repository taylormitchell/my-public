import SwiftUI

/// A comment in a todo's Comments section (COM-04, COM-05): its text, then its author session and date. A tap opens the comment page; press and hold for its menu.
struct CommentRow: View {
    let comment: MockComment

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 28)
            VStack(alignment: .leading, spacing: 3) {
                Text(comment.text).lineLimit(4)
                HStack(spacing: 4) {
                    if let author = comment.author {
                        Text(author).foregroundStyle(.purple).lineLimit(1)
                        Text("·")
                    }
                    Text(comment.date)
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
        }
        .contextMenu {
            Button {} label: { Label("Open", systemImage: "arrow.up.forward.square") }
            Button {} label: { Label("Copy Link", systemImage: "link") }
            Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
        }
    }
}

/// A comment opened as its own page (COM-01, COM-07 to COM-10): title, its fields, then the Markdown body.
struct CommentPageMockup: View {
    var body: some View {
        MockStack(back: ["Ori", "my", "areas", "dev", "Try Claude Max"]) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "bubble.left").font(.title2).foregroundStyle(.secondary)
                        Text("Cut agent work over to Claude").font(.title.bold())
                    }
                    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 12) {
                        GridRow {
                            label("Author")
                            Chip(symbol: "", text: "Claude Max trial and model migration", dot: .purple)
                        }
                        GridRow {
                            label("When")
                            Text("Nov 3, 2026 at 9:44 PM")
                        }
                        GridRow {
                            label("About")
                            Menu("None") {}.foregroundStyle(.tint)
                        }
                        GridRow {
                            label("Tag")
                            Menu("None") {}.foregroundStyle(.tint)
                        }
                    }
                    .font(.subheadline)
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    Text("""
                        Commit f98d671be0. Luna maps to Haiku; Sol and Terra map to Sonnet. Reader chat is now `claude-agent/sonnet#low`, Ankify `claude-agent/haiku#xhigh`, nightly checks `claude-agent/sonnet#high`, bills-review and investigator `claude-agent/sonnet#high`, and the default model `claude-agent/haiku`.

                        The delegation skill prefers Claude, with OpenAI as the fallback for Claude limits. Reader's Ankify quota fallback now recognizes Claude limits, which arrive as `provider.unknown`.
                        """)
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { RouteTitle(route: ["my", "areas", "dev", "Try Claude Max"]) }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button {} label: { Label("Open Author Session", systemImage: "arrow.up.forward.app") }
                        Button {} label: { Label("Copy Link", systemImage: "link") }
                        Button(role: .destructive) {} label: { Label("Remove", systemImage: "trash") }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
            }
        }
    }

    private func label(_ text: String) -> some View {
        Text(text).foregroundStyle(.secondary)
    }
}

/// Add Comment (COM-06): the body, and a tag. Saves on Add.
struct AddCommentSheet: View {
    @State private var text = "Staying on Max through December. Revisit before the January renewal."
    @State private var tag = "Decision"
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Comment", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                        .focused($focused)
                }
                Section {
                    Picker(selection: $tag) {
                        ForEach(["None", "Decision", "Question", "Update"], id: \.self) { Text($0) }
                    } label: {
                        Label { Text("Tag") } icon: { FieldIcon(symbol: "tag.fill", color: .green) }
                    }
                }
            }
            .navigationTitle("Add Comment")
            .routeSubtitle(["Try Claude Max"])
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                ToolbarItem(placement: .confirmationAction) { Button("Add") {}.fontWeight(.semibold) }
            }
            .task {
                try? await Task.sleep(for: .milliseconds(700))
                focused = true
            }
        }
    }
}
