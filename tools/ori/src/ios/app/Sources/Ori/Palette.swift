import SwiftUI

/// What opened the palette: the page under it, whose commands it offers (nil on Home).
struct PaletteOpening: Equatable {
    let page: String?
}

extension View {
    /// The bar at the bottom of a page (ORI-177): the search pill and, where the page can add, the `+`. It gives way to the keyboard, so it hides while a text field is focused, and to the palette, which a hardware keyboard opens with no software keyboard to hide it.
    func searchBar(page: String?, plus: Bool = false, fromHome: Bool = false, hidden: Bool = false) -> some View {
        modifier(SearchBar(page: page, plus: plus, fromHome: fromHome, hidden: hidden))
    }
}

private struct SearchBar: ViewModifier {
    let page: String?
    let plus: Bool
    let fromHome: Bool
    let hidden: Bool
    @ObservedObject private var keyboard = KeyboardWatch.shared
    @EnvironmentObject private var presenter: OriPresenter

    private static let height: CGFloat = 52
    private var shown: Bool { !hidden && !keyboard.shown && presenter.palette == nil }

    /// The bar stands on the screen's own bottom edge and ignores the keyboard's: iOS can keep part of a keyboard's inset when a page is left with a field open, and the bar then stayed above the bottom until a restart. The inset under it only keeps the last rows clear of it.
    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom, spacing: 0) { if shown { Color.clear.frame(height: Self.height).allowsHitTesting(false) } }
            .overlay {
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    if shown { bar.transition(.opacity) }
                }
                .ignoresSafeArea(.keyboard, edges: .bottom)
            }
    }

    private var bar: some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 12) {
                Button { presenter.palette = PaletteOpening(page: page) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                        Text("Search")
                        Spacer(minLength: 0)
                    }
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 18)
                    .frame(height: 50)
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .capsule)
                .accessibilityLabel("Search")
                .accessibilityIdentifier("search-pill")
                if plus {
                    NewItemButton(fromHome: fromHome)
                        .labelStyle(.iconOnly)
                        .font(.title3.weight(.medium))
                        .foregroundStyle(.primary)
                        .glassEffect(.regular.interactive(), in: .circle)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 2)
        .onGeometryChange(for: Int.self) { Int($0.frame(in: .global).maxY) } action: { Trace.shared.note("bar", "\(page.map(Trace.name) ?? "home") bottom at \($0) of \(Int(UIScreen.main.bounds.height))") }
    }
}

/// Whether the software keyboard is up, so bottom chrome can give way to it.
@MainActor
final class KeyboardWatch: ObservableObject {
    static let shared = KeyboardWatch()
    @Published private(set) var shown = false

    private init() {
        for (name, up, said) in [(UIResponder.keyboardWillShowNotification, true, "up"), (UIResponder.keyboardWillHideNotification, false, "down")] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { notice in
                let frame = (notice.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
                MainActor.assumeIsolated { self.shown = up }
                Trace.shared.note("keyboard", "\(said), top at \(Int(frame.minY)), \(Int(frame.height)) high")
            }
        }
    }
}

/// The palette (ORI-175) as a phone opens it from the pill: item search and command search, the field above the keyboard and results growing up from it, the best match last so it sits next to the field. Before typing it lists the favourites, the page's commands and a strip of recent pages, nearest the thumb last; a result opens with a physical route (`OriNav.jump`).
struct OriPaletteView: View {
    let opening: PaletteOpening
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @EnvironmentObject private var presenter: OriPresenter
    @State private var query = ""
    @State private var items: [OriItem] = []
    @State private var recents: [OriItem] = []
    @State private var failure: String?
    @FocusState private var focused: Bool

    private var text: String { query.trimmingCharacters(in: .whitespaces) }
    private var page: PageCommands? { opening.page.map { PageCommands(path: $0, store: store, nav: nav, presenter: presenter) } }

    var body: some View {
        let pageCommands = page?.entries()
        VStack(spacing: 10) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if text.isEmpty { suggestions(pageCommands) } else { results(pageCommands) }
                }
                .padding(.horizontal, 8)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.never)
            field
        }
        .background { Rectangle().fill(.regularMaterial).ignoresSafeArea().onTapGesture { close() } }
        .onAppear { focused = true }
        .task(id: text) {
            guard !text.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            do {
                items = try await store.api.search(text)
                failure = nil
            } catch where error.isCancellation {
            } catch {
                failure = error.localizedDescription
            }
        }
        .task {
            let api = store.api
            let paths = OriRecents.paths.filter { $0 != opening.page }
            recents = await withTaskGroup(of: (Int, OriItem?).self) { group in
                for (index, path) in paths.enumerated() { group.addTask { (index, try? await api.get(path)) } }
                var found: [(Int, OriItem)] = []
                for await (index, item) in group { if let item { found.append((index, item)) } }
                return found.sorted { $0.0 < $1.0 }.map(\.1)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("palette")
    }

    private var field: some View {
        HStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Search items and commands", text: $query)
                    .focused($focused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit(openFirst)
                    .accessibilityIdentifier("palette-field")
            }
            .padding(.horizontal, 16)
            .frame(height: 48)
            .glassEffect(.regular, in: .capsule)
            Button(action: close) {
                Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 48, height: 48)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: .circle)
            .accessibilityLabel("Close Search")
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    @ViewBuilder private func suggestions(_ pageCommands: (CommandTarget, [CommandEntry])?) -> some View {
        let favourites = store.favourites.compactMap(\.item)
        if !favourites.isEmpty {
            header("Favourites")
            ForEach(favourites) { itemRow($0) }
        }
        if let page, let pageCommands, !pageCommands.1.isEmpty {
            header(store.label(of: page.path))
            ForEach(pageCommands.1.prefix(3), id: \.key) { entry in commandRow(entry.label, CommandSymbol.name(entry)) { page.perform(entry.id ?? "", pageCommands.0) } }
        }
        let recent = recents.filter { $0.resolved.path != opening.page }
        if !recent.isEmpty {
            header("Recent")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(recent) { item in
                        Button { pick(item) } label: {
                            HStack(spacing: 6) {
                                TileGlyph(item: item.resolved, size: 15)
                                Text(item.label).lineLimit(1)
                            }
                            .padding(.horizontal, 12)
                            .frame(height: 36)
                            .frame(maxWidth: 220)
                            .background(Color(.tertiarySystemFill), in: .capsule)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(item.label)
                    }
                }
                .padding(.horizontal, 12)
            }
            .padding(.bottom, 4)
        }
    }

    @ViewBuilder private func results(_ pageCommands: (CommandTarget, [CommandEntry])?) -> some View {
        let own = page?.all()?.1.filter { matches($0.label) } ?? []
        let global = SearchCommand.allCases.filter { $0.matches(text) }
        let view = opening.page.map { page in PageViewActions.listed.filter { matches($0.label) }.map { ($0, PageViewActions(page: page, store: store, nav: nav, presenter: presenter)) } } ?? []
        if !own.isEmpty || !global.isEmpty || !view.isEmpty {
            header("Commands")
            ForEach(global.reversed(), id: \.self) { command in commandRow(command.label, command.symbol) { Task { await run(command, store: store, nav: nav, presenter: presenter) } } }
            ForEach(view.reversed(), id: \.0.id) { command, actions in commandRow(command.label, command.symbol) { actions.run(command.id) } }
            if let page, let target = pageCommands?.0 {
                ForEach(own.reversed(), id: \.key) { entry in commandRow(entry.label, CommandSymbol.name(entry)) { page.perform(entry.id ?? "", target) } }
            }
        }
        if !items.isEmpty {
            header("Items")
            ForEach(Array(items.enumerated().reversed()), id: \.element.id) { index, item in itemRow(item, top: index == 0) }
        }
        if items.isEmpty, own.isEmpty, global.isEmpty, view.isEmpty {
            Text(failure ?? "No matches for “\(text)”").foregroundStyle(.secondary).padding(12)
        }
    }

    private func matches(_ label: String) -> Bool {
        text.lowercased().split(separator: " ").allSatisfy { label.lowercased().contains($0) }
    }

    private func header(_ title: String) -> some View {
        Text(title.uppercased()).font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 12).padding(.top, 14).padding(.bottom, 4)
    }

    private func itemRow(_ item: OriItem, top: Bool = false) -> some View {
        SearchItemRow(item: item, onPick: pick)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(top ? Color.accentColor.opacity(0.12) : .clear, in: .rect(cornerRadius: 14))
    }

    private func commandRow(_ label: String, _ symbol: String, _ perform: @escaping () -> Void) -> some View {
        Button { close(); perform() } label: {
            HStack(spacing: 12) {
                Image(systemName: symbol).foregroundStyle(.tint).frame(width: 28)
                Text(label)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private func pick(_ item: OriItem) {
        close()
        nav.jump(to: item, from: opening.page)
    }

    private func openFirst() {
        if let first = items.first { pick(first) }
    }

    private func close() {
        focused = false
        presenter.palette = nil
    }
}
