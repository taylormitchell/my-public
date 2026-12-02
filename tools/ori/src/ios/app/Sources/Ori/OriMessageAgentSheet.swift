import SwiftUI

/// Where a message goes: a session of the item's, one chosen from the servers' sessions, or a new one (AGT-12).
private enum Recipient: Hashable {
    case session(serverId: String, sessionId: String, title: String, state: String, uri: String)
    case new(serverId: String)

    var target: MessageTarget {
        switch self {
        case .session(let serverId, let sessionId, _, _, _): .session(serverId: serverId, sessionId: sessionId)
        case .new(let serverId): .new(serverId: serverId)
        }
    }

    var title: String {
        switch self {
        case .session(_, _, let title, _, _): title
        case .new: "New Session"
        }
    }

    var state: String? {
        if case .session(_, _, _, let state, _) = self { return state }
        return nil
    }

    var uri: URL? {
        if case .session(_, _, _, _, let uri) = self { return URL(string: uri) }
        return nil
    }
}

/// Message Agent (AGT-12): the session to send to (the item's own, a new one, or another), a message, and Send. A todo with no assignee is assigned to the session that gets the message. With several paths the first message makes the session and the rest go to it.
struct OriMessageAgentSheet: View {
    let paths: [String]
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var todos: [TodoDetail] = []
    @State private var servers: [String] = []
    @State private var recipient: Recipient?
    @State private var chosen: Recipient?
    @State private var text = ""
    @State private var sending = false
    @State private var error: String?
    @State private var choosing = false
    @State private var loaded = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("To") {
                    if let recipient {
                        Menu {
                            if let own = ownSession {
                                Picker("Session", selection: Binding(get: { recipient }, set: { self.recipient = $0 })) {
                                    Label(own.title, systemImage: "circle.fill").tag(own)
                                    if let chosen, chosen != own { Label(chosen.title, systemImage: "circle").tag(chosen) }
                                }
                            } else if let chosen {
                                Picker("Session", selection: Binding(get: { recipient }, set: { self.recipient = $0 })) {
                                    Label(chosen.title, systemImage: "circle").tag(chosen)
                                }
                            }
                            ForEach(servers, id: \.self) { server in
                                Button { self.recipient = .new(serverId: server) } label: { Label(servers.count > 1 ? "New Session on \(server)" : "New Session", systemImage: "plus") }
                            }
                            Button { choosing = true } label: { Label("Other Session…", systemImage: "magnifyingglass") }
                        } label: {
                            HStack(spacing: 12) {
                                FieldBadge(symbol: "sparkles", color: .purple)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(recipient.title).foregroundStyle(.primary).lineLimit(1)
                                    if let state = recipient.state {
                                        HStack(spacing: 5) {
                                            Circle().fill(sessionColor(state)).frame(width: 7, height: 7)
                                            Text(state.capitalized)
                                        }
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                    } else {
                                        Text("Sending assigns it to the session").font(.subheadline).foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                            }
                        }
                        .tint(.primary)
                        .accessibilityIdentifier("agent-recipient")
                        if let url = recipient.uri {
                            Button { UIApplication.shared.open(url) } label: { Label("Open in OpenCode", systemImage: "arrow.up.forward.app") }
                        }
                    } else if loaded {
                        Text("No agent servers are configured.").foregroundStyle(.secondary)
                    } else {
                        ProgressView()
                    }
                }
                Section {
                    TextField(recipient.map { $0.uri == nil ? "Message a new session (optional)…" : "Message this session…" } ?? "Message", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                        .focused($focused)
                        .accessibilityIdentifier("agent-message")
                }
            }
            .errorFooter(error)
            .navigationTitle("Message Agent")
            .navigationSubtitle(subtitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await send() } } label: { Label("Send", systemImage: "arrow.up") }
                        .buttonStyle(.borderedProminent)
                        .disabled(!canSend)
                        .accessibilityIdentifier("agent-send")
                }
            }
            .navigationDestination(isPresented: $choosing) {
                SessionChooser { session in
                    chosen = .session(serverId: session.serverId, sessionId: session.sessionId, title: session.title, state: session.state, uri: session.uri)
                    recipient = chosen
                    choosing = false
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

    private var subtitle: String {
        paths.count == 1 ? todos.first?.label ?? (paths[0] as NSString).lastPathComponent : "\(paths.count) items"
    }

    private var canSend: Bool {
        guard let recipient, !sending else { return false }
        return text.trimmed != nil || recipient.uri == nil
    }

    private var ownSession: Recipient? {
        guard paths.count == 1, let assignee = todos.first?.assignee, let id = assignee.sessionId, let server = assignee.session?.serverId ?? servers.first else { return nil }
        return .session(serverId: server, sessionId: id, title: assignee.label, state: assignee.state, uri: assignee.uri)
    }

    private func load() async {
        let api = store.api
        servers = (try? await api.opencodeServers()) ?? []
        todos = await withTaskGroup(of: (Int, TodoDetail?).self) { group in
            for (index, path) in paths.enumerated() { group.addTask { (index, try? await api.todo(path)) } }
            var found: [(Int, TodoDetail)] = []
            for await (index, todo) in group { if let todo { found.append((index, todo)) } }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
        recipient = ownSession ?? servers.first.map { .new(serverId: $0) }
        loaded = true
    }

    private func send() async {
        guard var target = recipient?.target else { return }
        sending = true
        error = nil
        do {
            for path in paths {
                let result = try await store.api.messageAgent(path, text: text.trimmingCharacters(in: .whitespacesAndNewlines), to: target)
                if case .new(let server) = target { target = .session(serverId: server, sessionId: result.sessionId) }
            }
            await store.refresh()
            dismiss()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
        sending = false
    }
}

/// Other Session…: the servers' sessions, searchable, most recent first.
private struct SessionChooser: View {
    let choose: (OriSessionSummary) -> Void
    @EnvironmentObject private var store: OriStore
    @State private var query = ""
    @State private var sessions: [OriSessionSummary] = []
    @State private var loading = true

    var body: some View {
        List {
            ForEach(sessions) { session in
                Button { choose(session) } label: {
                    HStack(spacing: 12) {
                        Circle().fill(sessionColor(session.state)).frame(width: 8, height: 8)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(session.title).foregroundStyle(.primary).lineLimit(2)
                            Text((session.directory as NSString).lastPathComponent).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if loading { ProgressView() }
        }
        .navigationTitle("Send To")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search sessions")
        .task(id: query) {
            loading = true
            try? await Task.sleep(for: .milliseconds(200))
            if !Task.isCancelled { sessions = (try? await store.api.searchSessions(query)) ?? [] }
            loading = false
        }
    }
}
