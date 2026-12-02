import SwiftUI

/// An opened folder or query (VW-01): entries as document rows, groups as section headers (LAY-19), inline expansion, the filtered row, and a creation draft when composing. Cards and Icons lay the entries out as a grid (LAY-01); `selected` names the rows chosen in selection mode (INT-05).
struct PageMockup: View {
    let page: MockPage
    var composing = false
    var layout = MockLayout.document
    private let selecting: Bool
    @State private var selection: Set<UUID>
    @State private var draft = "Call the plumber about the sink"
    @FocusState private var focused: Bool

    init(page: MockPage, composing: Bool = false, layout: MockLayout = .document, selected: Set<String> = []) {
        self.page = page
        self.composing = composing
        self.layout = layout
        selecting = !selected.isEmpty
        let entries = page.groups.flatMap { $0.entries.flatMap { [$0] + $0.children } }
        _selection = State(initialValue: Set(entries.filter { selected.contains($0.title) }.map(\.id)))
    }

    var body: some View {
        MockStack(back: page.back) {
            content
                .mockPage(page, composing: composing, selected: selecting ? selection.count : nil)
                .toolbar {
                    ToolbarItemGroup(placement: .keyboard) {
                        Menu {
                            NewItemTypes()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square")
                                Text("Todo")
                            }
                        }
                        Button {} label: { Label("Insert Item Link", systemImage: "at") }
                        Button {} label: { Label("Insert Line Break", systemImage: "return") }
                        Spacer()
                        Button("Done") {}.fontWeight(.semibold)
                    }
                }
                .task {
                    guard composing else { return }
                    try? await Task.sleep(for: .milliseconds(600))
                    focused = true
                }
        }
    }

    @ViewBuilder private var content: some View {
        if let error = page.error {
            ContentUnavailableView {
                Label("Query Couldn’t Run", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error)
            } actions: {
                Button("Retry") {}.buttonStyle(.borderedProminent)
                Button("Edit Query") {}
            }
        } else {
            switch layout {
            case .document: list
            case .cards: cards
            case .icons: icons
            }
        }
    }

    private var entries: [MockEntry] { page.groups.flatMap(\.entries) }

    private var cards: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                ForEach(entries) { entry in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            MockGlyph(entry: entry, interactive: false)
                            Text(entry.title).font(.headline).lineLimit(1)
                        }
                        Text(entry.summary.map(\.text).joined(separator: " · "))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(4)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, minHeight: 136, alignment: .topLeading)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .contextMenu { RowMenu(entry: entry) }
                }
            }
            .padding(.horizontal, 16)
        }
        .background(Color(.systemGroupedBackground))
    }

    private var icons: some View {
        ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 22) {
                ForEach(entries) { entry in
                    VStack(spacing: 6) {
                        Group {
                            switch entry.kind {
                            case .todo(let state, let agent): TodoGlyph(state: state, agent: agent, size: 52)
                            case .markdown: Image(systemName: "doc.text.fill").font(.system(size: 54)).foregroundStyle(.gray)
                            default: Image(systemName: "folder.fill").font(.system(size: 62)).foregroundStyle(.tint)
                            }
                        }
                        .frame(height: 72)
                        Text(entry.title)
                            .font(.footnote)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                    }
                    .contextMenu { RowMenu(entry: entry) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
    }

    private var list: some View {
        List(selection: $selection) {
            if composing {
                HStack(spacing: 12) {
                    TodoGlyph(state: .ready).frame(width: 28)
                    TextField("New Item", text: $draft).focused($focused)
                }
                .frame(minHeight: 32)
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 16))
            }
            ForEach(page.groups) { group in
                if let title = group.title {
                    Section {
                        rows(group.entries)
                    } header: {
                        HStack(spacing: 6) {
                            Text(title).font(.headline).foregroundStyle(.primary)
                            Text("\(group.entries.count)").foregroundStyle(.secondary)
                            Spacer()
                            Disclosure(open: true)
                        }
                        .textCase(nil)
                    }
                } else {
                    rows(group.entries)
                }
            }
            if page.filtered > 0 {
                FilteredRow(count: page.filtered).listRowSeparator(.hidden).padding(.top, 4)
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 36)
        .environment(\.editMode, .constant(selecting ? .active : .inactive))
    }

    private func rows(_ entries: [MockEntry]) -> some View {
        ForEach(entries) { entry in
            MockRow(entry: entry, expanded: !entry.children.isEmpty).mockRowActions(entry)
            ForEach(entry.children) { child in
                MockRow(entry: child).padding(.leading, 28).mockRowActions(child)
            }
        }
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 16))
    }
}
