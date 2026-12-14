import SwiftUI

/// Message assignee (AGT-12): a message sent through the provider of each item's assignee, or of its own link when it has no assignee.
struct OriMessageAssigneeSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var todos: [TodoDetail] = []
    @State private var text = ""
    @State private var sending = false
    @State private var error: String?
    @State private var loaded = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("To") {
                    if let first = recipients.first {
                        HStack(spacing: 12) {
                            FieldBadge(symbol: "sparkles", color: .purple)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(recipients.count == 1 ? first.title?.trimmed ?? first.uri : "\(recipients.count) recipients").foregroundStyle(.primary).lineLimit(1)
                                if recipients.count == 1 {
                                    HStack(spacing: 5) {
                                        Circle().fill(sessionColor(first.state)).frame(width: 7, height: 7)
                                        Text(first.display)
                                    }
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("agent-recipient")
                    } else if loaded {
                        Text("Nothing here can be messaged.").foregroundStyle(.secondary)
                    } else {
                        ProgressView()
                    }
                }
                Section {
                    TextField("Message", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                        .focused($focused)
                        .accessibilityIdentifier("agent-message")
                }
            }
            .errorFooter(error)
            .navigationTitle("Message")
            .navigationSubtitle(paths.count == 1 ? todos.first?.label ?? (paths[0] as NSString).lastPathComponent : "\(paths.count) items")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await send() } } label: { Label("Send", systemImage: "arrow.up") }
                        .buttonStyle(.borderedProminent)
                        .disabled(recipients.isEmpty || text.trimmed == nil || sending)
                        .accessibilityIdentifier("agent-send")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .task { await load() }
        .task {
            try? await Task.sleep(for: .milliseconds(700))
            focused = true
        }
    }

    private var recipients: [OriLinkDetails] {
        todos.compactMap { $0.assignee?.details ?? $0.item.linkDetails }
    }

    private func load() async {
        let api = store.api
        todos = await withTaskGroup(of: (Int, TodoDetail?).self) { group in
            for (index, path) in paths.enumerated() { group.addTask { (index, try? await api.todo(path)) } }
            var found: [(Int, TodoDetail)] = []
            for await (index, todo) in group { if let todo { found.append((index, todo)) } }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
        loaded = true
    }

    private func send() async {
        guard let message = text.trimmed else { return }
        sending = true
        error = nil
        do {
            for recipient in recipients { try await store.api.sendToLink(recipient.uri, text: message) }
            await store.refresh()
            dismiss()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
        sending = false
    }
}
