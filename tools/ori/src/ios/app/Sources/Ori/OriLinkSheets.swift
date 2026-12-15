import SwiftUI

/// What a provider's search finds, searchable, for Link from… and Assign…: any provider that can search, or one.
struct LinkChooser: View {
    var provider: String? = nil
    var send = false
    var title = "Link from"
    let choose: (OriLinkResult) -> Void
    @EnvironmentObject private var store: OriStore
    @State private var query = ""
    @State private var results: [OriLinkResult] = []
    @State private var loading = true
    @State private var failure: String?

    var body: some View {
        List {
            ForEach(results) { result in
                Button { choose(result) } label: {
                    HStack(spacing: 12) {
                        Circle().fill(sessionColor(result.state ?? "unknown")).frame(width: 8, height: 8)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(result.title).foregroundStyle(.primary).lineLimit(2)
                            if let subtitle = result.subtitle?.trimmed ?? result.stateLabel?.trimmed { Text(subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                        }
                    }
                }
            }
            if loading { ProgressView() }
            if let failure { Text(failure).font(.footnote).foregroundStyle(.secondary) }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        .accessibilityIdentifier("link-chooser")
        .task(id: query) {
            loading = true
            try? await Task.sleep(for: .milliseconds(200))
            if !Task.isCancelled {
                do {
                    results = try await store.api.searchLinks(query, provider: provider, send: send)
                    failure = nil
                } catch where !error.isCancellation {
                    results = []
                    failure = error.localizedDescription
                } catch {}
            }
            loading = false
        }
    }
}

/// Assign…: the todos take the picked thing as their assignee.
struct OriAssignSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            LinkChooser(send: true, title: "Assign") { result in
                Task {
                    _ = await store.predicting(nil, failure: "Could not assign") { try await store.api.updateTodos(paths, ["assignee": .string(result.uri)]) }
                    dismiss()
                }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .presentationDetents([.large])
    }
}

/// Link details (VW-08): everything a provider says of each link the items carry, whichever plugin it is.
struct OriLinkDetailsSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var all: [OriLinkDetails] = []
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                ForEach(all, id: \.uri) { details in
                    Section(details.provider.capitalized) { content(details) }
                }
                if all.isEmpty { Text(loaded ? "No provider has details for this link." : "Loading…").foregroundStyle(.secondary) }
            }
            .navigationTitle("Link details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .accessibilityIdentifier("link-details")
        }
        .presentationDetents([.medium, .large])
        .task {
            let api = store.api
            var found: [OriLinkDetails] = []
            for path in paths { if let todo = try? await api.todo(path) { found += todo.allDetails } }
            all = found
            loaded = true
        }
    }

    @ViewBuilder private func content(_ details: OriLinkDetails) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(details.title?.trimmed ?? details.uri).font(.headline)
            HStack(spacing: 5) {
                Circle().fill(sessionColor(details.state)).frame(width: 8, height: 8)
                Text(details.display)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            if let subtitle = details.subtitle?.trimmed { Text(subtitle).font(.subheadline).foregroundStyle(.secondary) }
        }
        if let unread = details.unread { LabeledContent("Unread", value: unread.label) }
        if let source = details.source { LabeledContent("Source", value: source) }
        ForEach(details.badges ?? [], id: \.label) { Text($0.label) }
        LabeledContent("Link") { Text(details.uri).font(.footnote).lineLimit(2).textSelection(.enabled) }
        if let at = details.updatedAt { LabeledContent("Updated", value: at) }
        if let error = details.error { LabeledContent("Not refreshed", value: error) }
        if let open = details.open, let url = URL(string: open) {
            Button { UIApplication.shared.open(url) } label: { Label("Open", systemImage: "arrow.up.forward.app") }
        }
        ForEach(details.actions ?? [], id: \.url) { action in
            if let url = URL(string: action.url) { Button { UIApplication.shared.open(url) } label: { Label(action.label, systemImage: "arrow.up.forward") } }
        }
    }
}
