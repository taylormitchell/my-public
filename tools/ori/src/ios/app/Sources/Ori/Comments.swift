import SwiftUI

extension Notification.Name {
    /// Posted after a comment is added, edited or removed, so the Comments section and the comment page read again.
    static let oriCommentsChanged = Notification.Name("oriCommentsChanged")
}

extension OriComment {
    /// A comment's address (COM-08): its directory's route with the comment's path as the fragment.
    var link: String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.!~*'()")
        let encode = { (text: String) in text.addingPercentEncoding(withAllowedCharacters: allowed) ?? text }
        return "ori:/\(directoryPath.split(separator: "/").map { encode(String($0)) }.joined(separator: "/"))#\(encode(path))"
    }

    /// The time on a comment's row: the time today, the month and day this year, otherwise with the year.
    var timeLabel: String {
        guard let createdAt, let date = CalendarDate.instant(createdAt) else { return createdAt ?? "" }
        if Calendar.current.isDateInToday(date) { return date.formatted(.dateTime.hour().minute()) }
        let sameYear = Calendar.current.component(.year, from: date) == Calendar.current.component(.year, from: Date())
        return sameYear ? date.formatted(.dateTime.month(.abbreviated).day()) : date.formatted(.dateTime.month(.abbreviated).day().year())
    }

    /// The time on the comment's page: "Today, 9:12 AM" or "Oct 30, 2026 at 4:05 PM".
    var whenLabel: String {
        guard let createdAt, let date = CalendarDate.instant(createdAt) else { return createdAt ?? "Unknown" }
        let time = date.formatted(.dateTime.hour().minute())
        if Calendar.current.isDateInToday(date) { return "Today, \(time)" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday, \(time)" }
        return date.formatted(.dateTime.month(.abbreviated).day().year().hour().minute())
    }
}

/// Loads a directory's comments for `ori-view`, which builds the Comments section's rows (COM-04): folded by default and shared with the other clients, then an Add a Comment row, the three newest comments and Show N Older. A directory with no comments shows none.
struct CommentsSection: View {
    let path: String
    @EnvironmentObject private var store: OriStore

    static func key(_ path: String) -> DisclosureKey {
        DisclosureKey(hostKind: "directory", hostPath: path, path: (path.isEmpty ? "" : path + "/") + ".ori/comments")
    }

    var body: some View {
        // Room under the last row for the floating New button.
        Color.clear.frame(height: 64).listRowSeparator(.hidden).listRowInsets(EdgeInsets()).accessibilityHidden(true)
            .task(id: store.allComments.contains(path)) { await store.open(path) }
            .onReceive(NotificationCenter.default.publisher(for: .oriCommentsChanged)) { _ in Task { await store.commentsChanged(path) } }
    }
}

/// A comment in a Comments section (COM-05): its title, then its author session and time. A tap opens the comment; press and hold for its menu.
struct CommentEntryRow: View {
    let comment: OriComment
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        Button { nav.path.append(OriRoute.comment(comment.path)) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 28)
                VStack(alignment: .leading, spacing: 3) {
                    Text(comment.label).lineLimit(4).multilineTextAlignment(.leading)
                    HStack(spacing: 4) {
                        if let author = comment.authorLabel {
                            Text(author).foregroundStyle(.purple).lineLimit(1)
                            Text("·")
                        }
                        Text(comment.timeLabel)
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("comment-\(comment.label)")
        .contextMenu { CommentMenuItems(comment: comment, removed: nil) }
    }
}

/// A comment's commands (COM-05, COM-08, COM-09): Open, Copy Link, Delete. `removed` runs after Delete on a comment's own page.
struct CommentMenuItems: View {
    let comment: OriComment
    let removed: (() -> Void)?
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav

    var body: some View {
        if removed == nil {
            Button { nav.path.append(OriRoute.comment(comment.path)) } label: { Label("Open", systemImage: "arrow.up.forward.square") }
        }
        Button { UIPasteboard.general.string = comment.link } label: { Label("Copy Link", systemImage: "link") }
        Button(role: .destructive) {
            Task {
                do {
                    try await store.api.removeComment(comment.path)
                    NotificationCenter.default.post(name: .oriCommentsChanged, object: nil)
                    removed?()
                    await store.refresh()
                } catch where !error.isCancellation {
                    store.banner = "Could not delete the comment: \(error.localizedDescription)"
                } catch {}
            }
        } label: {
            Label("Delete", systemImage: "trash")
        }
    }
}

