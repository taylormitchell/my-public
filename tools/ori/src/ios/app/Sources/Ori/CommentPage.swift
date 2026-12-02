import SwiftUI

/// A comment opened as its own page (COM-07): its title, its fields in one grouped block as Mail's header, then the Markdown body. Tag and About are set when the comment is added and read-only here; the title and body edit from the menu.
struct CommentPage: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @State private var comment: OriComment?
    @State private var missing = false
    @State private var editing = false

    var body: some View {
        Group {
            if let comment {
                content(comment)
            } else if missing {
                ContentUnavailableView("Comment Not Found", systemImage: "bubble.left", description: Text("This comment is no longer available."))
            } else {
                ProgressView()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { routeTitle }
            if let comment {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if comment.authorIsSession, let url = comment.author.flatMap(URL.init(string:)) {
                            Button { UIApplication.shared.open(url) } label: { Label("Open Author Session", systemImage: "arrow.up.forward.app") }
                        }
                        Button { editing = true } label: { Label("Edit", systemImage: "pencil") }
                        CommentMenuItems(comment: comment) { if !nav.path.isEmpty { nav.path.removeLast() } }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                    .accessibilityIdentifier("comment-menu")
                }
            }
        }
        .task { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .oriCommentsChanged)) { _ in Task { await load() } }
        .sheet(isPresented: $editing) {
            if let comment { CommentEditSheet(comment: comment).environmentObject(store) }
        }
    }

    private func load() async {
        do {
            comment = try await store.api.comment(path)
        } catch where !error.isCancellation {
            missing = comment == nil
        } catch {}
    }

    /// The nav bar's centre: the nearest levels of the comment's route, and a menu of every level for Up (NAV-04).
    private var routeTitle: some View {
        let directory = comment?.directoryPath ?? (path as NSString).deletingLastPathComponent
        let stops = [""] + directory.split(separator: "/").indices.map { directory.split(separator: "/").map(String.init)[...$0].joined(separator: "/") }
        return Menu {
            ForEach(stops, id: \.self) { stop in
                Button { nav.openPage(stop) } label: { Label(store.label(of: stop), systemImage: stop.isEmpty ? "externaldrive" : "folder") }
            }
        } label: {
            HStack(spacing: 4) {
                Text(stops.suffix(2).map { store.label(of: $0) }.joined(separator: " › ")).lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2.weight(.bold))
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.secondary)
        }
    }

    private func content(_ comment: OriComment) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: "bubble.left").font(.title2).foregroundStyle(.secondary)
                    Text(comment.label).font(.title.bold())
                }
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 12) {
                    if let author = comment.authorLabel {
                        GridRow {
                            field("Author")
                            if comment.authorIsSession, let url = comment.author.flatMap(URL.init(string:)) {
                                Button { UIApplication.shared.open(url) } label: { FieldChip(symbol: "", text: author, dot: .purple) }.buttonStyle(.plain)
                            } else {
                                Text(author)
                            }
                        }
                    }
                    GridRow {
                        field("When")
                        Text(comment.whenLabel)
                    }
                    GridRow {
                        field("About")
                        if let about = comment.about {
                            Button(about) { openAbout(comment, about) }
                        } else {
                            Text("None").foregroundStyle(.secondary)
                        }
                    }
                    GridRow {
                        field("Tag")
                        Text(comment.tag?.capitalized ?? "None").foregroundStyle(comment.tag == nil ? .secondary : .primary)
                    }
                }
                .font(.subheadline)
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                if let body = comment.body.trimmed {
                    Text((try? AttributedString(markdown: body, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(body))
                        .textSelection(.enabled)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
        }
    }

    private func field(_ text: String) -> some View {
        Text(text).foregroundStyle(.secondary)
    }

    private func openAbout(_ comment: OriComment, _ about: String) {
        let target = comment.directoryPath.isEmpty ? about : "\(comment.directoryPath)/\(about)"
        Task {
            if let item = try? await store.api.get(target) { nav.open(item) } else { store.banner = "\(about) is no longer there" }
        }
    }
}

/// Edits a comment's title (its summary) and body (COM-07). Each Save is one change that keeps the file name.
private struct CommentEditSheet: View {
    let comment: OriComment
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var text: String
    @State private var error: String?

    init(comment: OriComment) {
        self.comment = comment
        _title = State(initialValue: comment.summary ?? "")
        _text = State(initialValue: comment.body)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Title") {
                    TextField(comment.label, text: $title)
                }
                Section("Body") {
                    TextField("Body", text: $text, axis: .vertical).lineLimit(6 ... 16)
                }
            }
            .errorFooter(error)
            .navigationTitle("Edit Comment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    SaveButton(error: $error) {
                        try await store.api.updateComment(comment.path, summary: title.trimmed, body: text)
                        NotificationCenter.default.post(name: .oriCommentsChanged, object: nil)
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
