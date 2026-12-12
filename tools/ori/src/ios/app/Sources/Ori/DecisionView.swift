import SwiftUI

/// A decision as `/get` returns it (DCN-05): the file's frontmatter and its context and questions.
struct OriDecision: Decodable {
    struct Option: Decodable {
        let label: String
        let description: String?
        let recommended: Bool
        let chosen: Bool
    }

    struct Question: Decodable {
        let title: String
        let multiple: Bool
        let options: [Option]
        let note: String?
        let prose: String?

        var answered: Bool { options.contains { $0.chosen } || note?.trimmed != nil }
    }

    struct Body: Decodable {
        let context: String
        let questions: [Question]
    }

    let path: String
    let name: String
    let title: String?
    let frontmatter: [String: JSONValue]
    let authorTitle: String?
    let decision: Body?

    enum Status: String { case open, answered, withdrawn }

    var status: Status { Status(rawValue: frontmatter["status"]?.string ?? "") ?? .open }
    var label: String { title?.trimmed ?? name }
    var author: String? { frontmatter["author"]?.string }
    var asker: String? { authorTitle?.trimmed ?? (author?.hasPrefix("opencode://session/") == true ? "agent" : author) }
    var links: [String] { if case .array(let values)? = frontmatter["links"] { return values.compactMap(\.string) } else { return [] } }
    var questions: [Question] { decision?.questions ?? [] }
}

extension OriItem {
    var decisionStatus: OriDecision.Status { OriDecision.Status(rawValue: frontmatter["status"]?.string ?? "") ?? .open }
}

/// A decision's diamond (DCN-05): an outline in the attention colour when open, filled grey when answered, faint and dashed-looking when withdrawn.
struct DecisionGlyph: View {
    let status: OriDecision.Status
    var size: CGFloat = 17

    var body: some View {
        switch status {
        case .open: Image(systemName: "diamond").font(.system(size: size, weight: .semibold)).foregroundStyle(.orange)
        case .answered: Image(systemName: "diamond.fill").font(.system(size: size)).foregroundStyle(.gray)
        case .withdrawn: Image(systemName: "diamond").font(.system(size: size, weight: .light)).foregroundStyle(.gray.opacity(0.7))
        }
    }
}

private enum DecisionTime {
    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    static func clock(_ iso: String?) -> String {
        guard let date = date(iso) else { return iso ?? "" }
        let time = date.formatted(date: .omitted, time: .shortened)
        return Calendar.current.isDateInToday(date) ? "today \(time)" : "\(date.formatted(.dateTime.month(.abbreviated).day())) \(time)"
    }

    static func ago(_ iso: String?) -> String {
        guard let date = date(iso) else { return "" }
        return date.formatted(.relative(presentation: .named, unitsStyle: .wide))
    }
}

/// A decision opened as its own page (DCN-05): one scrolling form with Send pinned at the bottom. Each choice and note is written to the file as it is made (DCN-03); an answered or withdrawn decision reads only until Reopen.
struct DecisionView: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @State private var decision: OriDecision?
    @State private var failure: String?
    @State private var alternatives: Set<Int> = []
    @State private var drafts: [Int: String] = [:]
    @State private var keyboard = false
    @State private var writes = DecisionWrites()
    @State private var sending = false

    var body: some View {
        Group {
            if let decision {
                page(decision)
            } else if let failure {
                ContentUnavailableView {
                    Label("Could Not Open", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure)
                } actions: {
                    Button("Retry") { Task { await load() } }.buttonStyle(.borderedProminent)
                }
            } else {
                ProgressView()
            }
        }
        .searchBar(page: path, hidden: decision?.status == .open)
        .navigationTitle(decision?.label ?? (path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let decision, decision.status != .open {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button { Task { await decide(["action": "reopen"]) } } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }
                    } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityIdentifier("decision-menu")
                }
            }
        }
        .task { await store.open(path) }
        .task { await load() }
        .refreshable { await load() }
        .onAppear { OriRecents.note(path) }
        .onReceive(NotificationCenter.default.publisher(for: .oriIndexCaughtUp)) { _ in Task { await load() } }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboard = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboard = false }
        .banner()
    }

    private func page(_ decision: OriDecision) -> some View {
        let open = decision.status == .open
        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header(decision)
                banner(decision)
                if let context = decision.decision?.context.trimmed {
                    Text(markdown(context)).font(.body).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(Array(decision.questions.enumerated()), id: \.offset) { index, question in
                    QuestionSection(
                        index: index, question: question, status: decision.status, expanded: alternatives.contains(index),
                        note: Binding(get: { drafts[index] ?? question.note ?? "" }, set: { drafts[index] = $0 }),
                        toggle: { toggle(index) }, commit: { await flush() }, decide: { await answer($0) }
                    )
                }
                if !open, decision.status == .answered {
                    Text("Tap a question to see the alternatives.").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            if open, !keyboard { footer(decision) }
        }
    }

    private func header(_ decision: OriDecision) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                DecisionGlyph(status: decision.status, size: 22).padding(.top, 5)
                Text(decision.label).font(.title.bold()).fixedSize(horizontal: false, vertical: true)
            }
            let age = DecisionTime.ago(decision.frontmatter["createdAt"]?.string)
            if decision.asker != nil || !age.isEmpty {
                HStack(spacing: 6) {
                    if let asker = decision.asker {
                        if let author = decision.author { Button { openLink(author) } label: { Pill(text: asker) }.buttonStyle(.plain) } else { Pill(text: asker) }
                    }
                    if !age.isEmpty { Pill(text: "asked \(age)") }
                }
            }
            if !decision.links.isEmpty {
                FlowLinks(links: decision.links, open: openLink)
            }
        }
    }

    @ViewBuilder private func banner(_ decision: OriDecision) -> some View {
        switch decision.status {
        case .answered:
            let frontmatter = decision.frontmatter
            let delivered = frontmatter["deliveredAt"]?.string
            let asker = decision.asker ?? "the agent"
            VStack(alignment: .leading, spacing: 4) {
                Text("✓ Answered \(DecisionTime.clock(frontmatter["answeredAt"]?.string))" + (delivered != nil ? " · delivered to \(asker) \(DecisionTime.clock(delivered))" : decision.author != nil && frontmatter["deliveryError"]?.string == nil ? " · sending to \(asker)…" : ""))
                if let error = frontmatter["deliveryError"]?.string { Text("Not delivered: \(error)").foregroundStyle(.red) }
                if let author = decision.author { Button("Open session") { openLink(author) } }
            }
            .font(.subheadline).foregroundStyle(.green)
            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(Color.green.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.green.opacity(0.3)))
        case .withdrawn:
            VStack(alignment: .leading, spacing: 6) {
                Text("Withdrawn" + (decision.asker.map { " by \($0)" } ?? "") + (decision.frontmatter["withdrawnReason"]?.string.map { ": \($0)" } ?? ""))
                if let replacement = decision.frontmatter["supersededBy"]?.string {
                    Button("Open the replacement") { openLink(replacement) }
                }
            }
            .font(.subheadline).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(Color.gray.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
        case .open:
            EmptyView()
        }
    }

    private func footer(_ decision: OriDecision) -> some View {
        VStack(spacing: 8) {
            Button { Task { sending = true; await answer(["action": "send"]); sending = false } } label: {
                Text(sending ? "Sending…" : decision.asker.map { "Send to \($0)" } ?? "Send").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .disabled(sending)
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("decision-send")
            Button { Task { sending = true; await answer(["action": "accept-recommendations"]); sending = false } } label: {
                Text("Accept recommendations").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("decision-accept")
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 8)
        .background(.bar)
    }

    private func toggle(_ index: Int) {
        if alternatives.contains(index) { alternatives.remove(index) } else { alternatives.insert(index) }
    }

    private func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }

    private func openLink(_ link: String) {
        if link.range(of: "^[a-zA-Z][a-zA-Z0-9+.-]*:", options: .regularExpression) != nil {
            if let url = URL(string: link) { UIApplication.shared.open(url) }
        } else {
            let target = link.hasPrefix("/") ? String(link.dropFirst()) : link
            Task { if let item = try? await store.api.get(target) { nav.open(item) } }
        }
    }

    private func load() async {
        do {
            let data = try await store.api.transport.call("/get", body: JSONEncoder().encode(["path": path]))
            decision = try JSONDecoder().decode(OriDecision.self, from: data)
            failure = nil
        } catch where error.isCancellation {
        } catch {
            if decision == nil { failure = (error as? OriError)?.message ?? error.localizedDescription }
        }
    }

    /// A choice, Send or Accept: the notes typed so far are written first, so the file holds them in order.
    private func answer(_ change: [String: Any]) async {
        hideKeyboard()
        await flush()
        await decide(change)
    }

    private func flush() async {
        guard let decision else { return }
        for (index, text) in drafts.sorted(by: { $0.key < $1.key }) where index < decision.questions.count {
            let saved = decision.questions[index].note ?? ""
            if text.trimmingCharacters(in: .whitespacesAndNewlines) != saved.trimmingCharacters(in: .whitespacesAndNewlines) {
                await decide(["action": "note", "question": index, "text": text])
            }
        }
        drafts = [:]
    }

    private func decide(_ change: [String: Any]) async {
        await writes.run {
            do {
                let body = try JSONSerialization.data(withJSONObject: ["path": path, "change": change])
                _ = try await store.api.transport.call("/decision/update", body: body)
                await load()
                await store.refresh()
            } catch where error.isCancellation {
            } catch {
                Notices.shared.show((error as? OriError)?.message ?? error.localizedDescription)
            }
        }
    }
}

struct QuestionSection: View {
    let index: Int
    let question: OriDecision.Question
    let status: OriDecision.Status
    let expanded: Bool
    @Binding var note: String
    let toggle: () -> Void
    let commit: () async -> Void
    let decide: ([String: Any]) async -> Void
    var interactive = true
    @FocusState private var focused: Bool

    private var asking: Bool { status == .open }
    private var open: Bool { asking && interactive }

    private var shown: [(offset: Int, element: OriDecision.Option)] {
        let all = Array(question.options.enumerated())
        if asking || expanded { return all }
        return question.answered ? all.filter { $0.element.chosen } : []
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: { if !open { toggle() } }) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(index + 1)").font(.subheadline).foregroundStyle(.tertiary)
                    Text(question.title).font(.headline).multilineTextAlignment(.leading)
                    if question.multiple { Text("· choose any").font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .buttonStyle(.plain)
            if let prose = question.prose?.trimmed {
                Text((try? AttributedString(markdown: prose, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(prose))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(shown, id: \.offset) { entry in
                optionRow(entry.element, at: entry.offset)
            }
            if open {
                TextField(question.options.isEmpty ? "Your answer" : "Note or your own answer", text: $note)
                    .focused($focused)
                    .submitLabel(.done)
                    .padding(12)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.gray.opacity(0.25)))
                    .accessibilityIdentifier("decision-note-\(index)")
                    .onSubmit { focused = false }
                    .onChange(of: focused) { _, isFocused in if !isFocused { Task { await commit() } } }
            } else if let saved = question.note?.trimmed {
                Text(saved)
                    .font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                    .background(Color.blue.opacity(0.07))
                    .overlay(alignment: .leading) { Rectangle().fill(Color.blue).frame(width: 3) }
            } else if !asking && !question.answered {
                Text("Skipped").font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }

    private func optionRow(_ option: OriDecision.Option, at offset: Int) -> some View {
        let dimmed = !open && !option.chosen
        let symbol = question.multiple ? (option.chosen ? "checkmark.square.fill" : "square") : (option.chosen ? "largecircle.fill.circle" : "circle")
        return Button {
            guard open else { return }
            var change: [String: Any] = ["action": "choose", "question": index, "option": offset]
            if !question.multiple { change["chosen"] = true }
            Task { await decide(change) }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: symbol).font(.title3).foregroundStyle(option.chosen ? Color.accentColor : .secondary)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(option.label).font(.body).multilineTextAlignment(.leading)
                        if option.recommended { Text("recommended").font(.caption).foregroundStyle(.green) }
                    }
                    if let description = option.description?.trimmed {
                        Text(description).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(option.chosen ? Color.accentColor.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(option.chosen ? Color.accentColor : Color.gray.opacity(0.3), lineWidth: option.chosen ? 1.5 : 1))
            .opacity(dimmed ? 0.5 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("decision-option-\(index)-\(offset)")
    }

}

/// Writes to one decision run one at a time, so a note and the choice made right after it reach the file in order.
private final class DecisionWrites {
    private var last: Task<Void, Never>?

    func run(_ work: @escaping () async -> Void) async {
        let before = last
        let next = Task { await before?.value; await work() }
        last = next
        await next.value
    }
}

private struct Pill: View {
    let text: String

    var body: some View {
        Text(text).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(Color.gray.opacity(0.14), in: Capsule())
    }
}

private struct FlowLinks: View {
    let links: [String]
    let open: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(links, id: \.self) { link in
                    Button { open(link) } label: {
                        Text(Self.label(link)).font(.footnote).foregroundStyle(Color.accentColor).lineLimit(1)
                            .padding(.horizontal, 10).padding(.vertical, 4)
                            .overlay(Capsule().stroke(Color.accentColor.opacity(0.4)))
                    }
                }
            }
        }
    }

    static func label(_ link: String) -> String {
        if link.hasPrefix("opencode://session/") { return "Session" }
        if let url = URL(string: link), let host = url.host, url.scheme?.hasPrefix("http") == true {
            let last = url.pathComponents.dropFirst().last.map { "/\($0)" } ?? ""
            return host.replacingOccurrences(of: "www.", with: "") + last
        }
        return link.split(separator: "/").last.map(String.init) ?? link
    }
}

/// An expanded decision row (DCN-05): its context and questions read-only, as its page draws them; tapping it opens the decision.
struct DecisionPreview: View {
    let path: String
    @EnvironmentObject private var store: OriStore
    @State private var decision: OriDecision?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let decision {
                if let context = decision.decision?.context.trimmed {
                    Text((try? AttributedString(markdown: context, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(context)).font(.subheadline)
                }
                ForEach(Array(decision.questions.enumerated()), id: \.offset) { index, question in
                    QuestionSection(index: index, question: question, status: decision.status, expanded: false, note: .constant(question.note ?? ""), toggle: {}, commit: {}, decide: { _ in }, interactive: false)
                }
            }
        }
        .allowsHitTesting(false)
        .padding(.leading, 40)
        .task(id: path) {
            guard let data = try? await store.api.transport.call("/get", body: JSONEncoder().encode(["path": path])) else { return }
            decision = try? JSONDecoder().decode(OriDecision.self, from: data)
        }
    }
}
