import SwiftUI
import WebKit

/// A Markdown file (FIL-05, VW-07): rendered, with Edit for the raw editor (EDT-10), which saves a version on Save. A quick note (NEW-10) opens straight into the editor.
struct MarkdownMockup: View {
    var editing = false
    var quickNote = false
    @State private var source: String
    @FocusState private var focused: Bool

    init(editing: Bool = false, quickNote: Bool = false) {
        self.editing = editing || quickNote
        self.quickNote = quickNote
        _source = State(initialValue: quickNote ? "" : Fixtures.intentions)
    }

    private var route: [String] { quickNote ? ["my", "drawer"] : ["my", "areas", "routines"] }

    var body: some View {
        MockStack(back: quickNote ? ["Ori"] : ["Ori", "my", "areas", "routines"]) {
            Group {
                if editing {
                    TextEditor(text: $source)
                        .focused($focused)
                        .padding(.horizontal, 14)
                        .overlay(alignment: .topLeading) {
                            if source.isEmpty {
                                Text("Start writing").foregroundStyle(.tertiary).padding(.horizontal, 19).padding(.top, 8)
                            }
                        }
                } else {
                    ScrollView { rendered.padding(.horizontal, 20).padding(.bottom, 24) }
                }
            }
            .navigationTitle(quickNote ? "2026-11-23-09-41-12-0500.md" : "intentions.md")
            .navigationBarTitleDisplayMode(.inline)
            .routeSubtitle(route)
            .toolbarTitleMenu { RouteItems(route: route) }
            .navigationBarBackButtonHidden(editing && !quickNote)
            .toolbar {
                if editing {
                    if !quickNote {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") {} }
                        ToolbarItem(placement: .topBarTrailing) { Button {} label: { Label("Preview", systemImage: "eye") } }
                    }
                    ToolbarItem(placement: .confirmationAction) { Button("Save") {}.fontWeight(.semibold) }
                    ToolbarItemGroup(placement: .keyboard) {
                        Button {} label: { Label("Heading", systemImage: "number") }
                        Button {} label: { Label("List", systemImage: "list.bullet") }
                        Button {} label: { Label("Bold", systemImage: "bold") }
                        Button {} label: { Label("Italic", systemImage: "italic") }
                        Button {} label: { Label("Link", systemImage: "link") }
                        Button {} label: { Label("Insert Item Link", systemImage: "at") }
                        Spacer()
                        Button {} label: { Label("Hide Keyboard", systemImage: "keyboard.chevron.compact.down") }
                    }
                } else {
                    ToolbarItem(placement: .topBarTrailing) { Button("Edit") {} }
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu { RowMenu(entry: .markdown("intentions.md")) } label: { Label("More", systemImage: "ellipsis") }
                    }
                }
            }
            .task {
                guard editing else { return }
                try? await Task.sleep(for: .milliseconds(700))
                focused = true
            }
        }
    }

    private var rendered: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Intentions").font(.largeTitle.bold()).padding(.top, 8)
            Text("Things I intend to do a set number of times within a period. An intention has a count and an end date, and it expires when the period ends: nothing rolls over. Standing floors with no end date are monitors in [Observe](https://example.com), and things to keep doing are [habits](https://example.com).")
            Text("One line per intention: what, the period, the target, and what counts it. The counter is either an Observe metric ID or the path of a sessions file with one `- YYYY-MM-DD` line per day. Observe charts each one, and a report lands on Due today each Monday.")
            Text("This week").font(.title2.bold()).padding(.top, 6)
            VStack(alignment: .leading, spacing: 8) {
                bullet("Puzzle twice. 2026-11-16 to 2026-11-22. Target 2. Counted by `areas/hobbies/finish-the-puzzle/sessions.md`.")
                bullet("Work out at home twice. 2026-11-16 to 2026-11-22. Target 2. Counted by `home-workouts`.")
                bullet("Call a friend once. 2026-11-16 to 2026-11-30. Target 1. Counted by `areas/friends/calls.md`.")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func bullet(_ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("•")
            Text(text)
        }
    }
}

/// An HTML app file (FIL-05, PA-48): the live page fills the screen under the navigation bar, edge to edge.
struct HTMLAppMockup: View {
    var body: some View {
        MockStack(back: ["Ori", "my", "tools", "sleep", "tracker", "designs"]) {
            HTMLView(html: Fixtures.sleepHTML)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle("sleep.html")
                .navigationBarTitleDisplayMode(.inline)
                .routeSubtitle(["tracker", "designs"])
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) { Button("Edit") {} }
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button {} label: { Label("Reload", systemImage: "arrow.clockwise") }
                            RowMenu(entry: .file("sleep.html"))
                        } label: { Label("More", systemImage: "ellipsis") }
                    }
                }
        }
    }
}

struct HTMLView: UIViewRepresentable {
    let html: String

    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.loadHTMLString(html, baseURL: nil)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// A database link (LNK-20, LNK-22): its tables, the first rows of one as a grid that scrolls sideways, and a SQL box.
struct DatabaseMockup: View {
    @State private var sql = "select name, kcal from meals where kcal < 400"
    private let columns = ["id", "name", "kcal", "eaten_at", "notes"]
    private let rows = [
        ["1", "Oatmeal", "300", "2026-11-21 08:10", "with berries and walnuts"],
        ["2", "Salad", "420", "2026-11-21 12:30", "chickpeas, feta"],
        ["3", "Soup", "250", "2026-11-21 18:45", "leftover squash"],
    ]

    var body: some View {
        MockStack(back: ["Ori", "ws", "notes"]) {
            List {
                Section {
                    Picker("Table", selection: .constant("meals")) {
                        Text("meals 3").tag("meals")
                        Text("plans 12").tag("plans")
                        Text("people 4").tag("people")
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 10) {
                            GridRow {
                                ForEach(columns, id: \.self) { Text($0).fontWeight(.semibold).foregroundStyle(.secondary) }
                            }
                            ForEach(rows.indices, id: \.self) { index in
                                Divider()
                                GridRow {
                                    ForEach(rows[index], id: \.self) { Text($0).lineLimit(1) }
                                }
                            }
                        }
                        .font(.subheadline.monospaced())
                        .padding(.vertical, 6)
                    }
                } footer: {
                    Text("3 rows")
                }
                Section("SQL") {
                    TextField("select * from …", text: $sql, axis: .vertical)
                        .font(.body.monospaced())
                        .lineLimit(2 ... 6)
                    Button {} label: { Label("Run", systemImage: "play.fill") }
                }
            }
            .inlineTitle("meals", route: ["ws", "notes"])
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { RowMenu(entry: .database("meals")) } label: { Label("More", systemImage: "ellipsis") }
                }
            }
        }
    }
}
