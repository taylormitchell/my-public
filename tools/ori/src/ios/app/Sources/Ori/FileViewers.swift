import SwiftUI
import OriEngine

/// A source file highlighted for its language, with line numbers (FIL-11). The tokens come from the highlighter the desktop
/// app draws with (`highlightCode` in the Rust core), and long lines scroll sideways rather than wrap.
struct CodeFileView: View {
    let text: String
    let language: String?

    var body: some View {
        let lines = max(1, text.reduce(into: 1) { count, char in if char == "\n" { count += 1 } } - (text.hasSuffix("\n") ? 1 : 0))
        PinnedScroll {
            HStack(alignment: .top, spacing: 12) {
                Text((1...lines).map(String.init).joined(separator: "\n"))
                    .foregroundStyle(.tertiary)
                    .multilineTextAlignment(.trailing)
                    .accessibilityHidden(true)
                Text(Self.highlighted(text, language: language)).textSelection(.enabled)
            }
            .font(.system(.footnote, design: .monospaced))
            .padding()
        }
        .accessibilityIdentifier("code-file")
    }

    static func highlighted(_ text: String, language: String?) -> AttributedString {
        var out = AttributedString(text)
        guard let language else { return out }
        let utf8 = text.utf8
        var cursor = utf8.startIndex
        var offset = 0
        func index(_ target: Int) -> String.Index {
            cursor = utf8.index(cursor, offsetBy: target - offset)
            offset = target
            return cursor
        }
        for token in highlightCode(language: language, code: text).sorted(by: { $0.start < $1.start }) where Int(token.start) >= offset {
            let start = index(Int(token.start))
            let end = index(Int(token.end))
            guard let color = color(token.token), let range = Range(start..<end, in: out) else { continue }
            out[range].foregroundColor = color
        }
        return out
    }

    private static func color(_ token: String) -> Color? {
        let kind = token.split(separator: ".").first.map(String.init) ?? token
        switch kind {
        case "keyword": return Color(uiColor: .systemPurple)
        case "string": return Color(uiColor: .systemGreen)
        case "number", "boolean", "constant": return Color(uiColor: .systemOrange)
        case "comment": return .secondary
        case "function": return Color(uiColor: .systemBlue)
        case "type", "tag": return Color(uiColor: .systemBrown)
        case "property", "attribute": return Color(uiColor: .systemTeal)
        case "variable" where token.contains("member"): return Color(uiColor: .systemTeal)
        default: return nil
        }
    }
}

/// Scrolls both ways with content smaller than the screen at its top left, where a two-way `ScrollView` would centre it.
private struct PinnedScroll<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        GeometryReader { geometry in
            ScrollView([.vertical, .horizontal]) {
                content.frame(minWidth: geometry.size.width, minHeight: geometry.size.height, alignment: .topLeading)
            }
        }
    }
}

/// A CSV or TSV file as a table, its first row the header (FIL-11). A tap on a column's name sorts by it, again reverses,
/// and a third time restores the file's order.
struct TableFileView: View {
    let rows: [[String]]
    @State private var sort: (column: Int, descending: Bool)?

    init(text: String, tabs: Bool) {
        rows = parseDelimited(text: text, tabs: tabs)
    }

    var body: some View {
        if let header = rows.first {
            let body = sorted(Array(rows.dropFirst()))
            let columns = max(header.count, body.prefix(1000).map(\.count).max() ?? 0)
            PinnedScroll {
                VStack(alignment: .leading, spacing: 0) {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
                    GridRow {
                        ForEach(0..<columns, id: \.self) { column in
                            Button { tap(column) } label: {
                                Text((column < header.count ? header[column] : "") + (sort?.column == column ? (sort!.descending ? " ↓" : " ↑") : "")).bold()
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    Divider()
                    ForEach(Array(body.prefix(2000).enumerated()), id: \.offset) { _, row in
                        GridRow {
                            ForEach(0..<columns, id: \.self) { column in
                                Text(column < row.count ? row[column] : "").lineLimit(3).textSelection(.enabled)
                            }
                        }
                    }
                }
                .font(.system(.footnote, design: .monospaced))
                .padding()
                Text("\(body.count) \(body.count == 1 ? "row" : "rows")\(body.count > 2000 ? ", 2000 shown" : "")").font(.footnote).foregroundStyle(.secondary).padding(.horizontal)
                }
            }
            .accessibilityIdentifier("table-file")
        } else {
            ContentUnavailableView("Empty File", systemImage: "tablecells")
        }
    }

    private func tap(_ column: Int) {
        if sort?.column != column { sort = (column, false) } else if sort?.descending == false { sort = (column, true) } else { sort = nil }
    }

    private func sorted(_ body: [[String]]) -> [[String]] {
        guard let sort else { return body }
        let cell = { (row: [String]) in sort.column < row.count ? row[sort.column] : "" }
        let numeric = body.allSatisfy { cell($0).isEmpty || Double(cell($0)) != nil }
        let ordered = body.sorted { a, b in
            numeric ? (Double(cell(a)) ?? 0) < (Double(cell(b)) ?? 0) : cell(a).localizedStandardCompare(cell(b)) == .orderedAscending
        }
        return sort.descending ? ordered.reversed() : ordered
    }
}

/// A JSON file as a tree whose objects and arrays fold, the first two levels open (FIL-11); text that is not JSON says
/// why and shows as code.
struct JSONFileView: View {
    let text: String

    var body: some View {
        if let value = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) {
            ScrollView {
                JSONNode(label: nil, value: value, depth: 0)
                    .font(.system(.footnote, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
            }
            .accessibilityIdentifier("json-file")
        } else {
            VStack(alignment: .leading, spacing: 0) {
                Text("Not valid JSON").font(.footnote).foregroundStyle(.secondary).padding([.horizontal, .top])
                CodeFileView(text: text, language: "json")
            }
        }
    }
}

private struct JSONNode: View {
    let label: String?
    let value: Any
    let depth: Int
    @State private var open: Bool

    init(label: String?, value: Any, depth: Int) {
        self.label = label
        self.value = value
        self.depth = depth
        _open = State(initialValue: depth < 2)
    }

    private var children: [(String, Any)]? {
        if let array = value as? [Any] { return array.enumerated().map { (String($0.offset), $0.element) } }
        if let object = value as? [String: Any] { return object.keys.sorted().map { ($0, object[$0]!) } }
        return nil
    }

    var body: some View {
        if let children, !children.isEmpty {
            DisclosureGroup(isExpanded: $open) {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(children.prefix(500), id: \.0) { child in
                        JSONNode(label: value is [Any] ? child.0 : "\"\(child.0)\"", value: child.1, depth: depth + 1)
                    }
                    if children.count > 500 { Text("\(children.count - 500) more").foregroundStyle(.secondary) }
                }
                .padding(.leading, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
            } label: {
                (key + Text(value is [Any] ? "[\(children.count)]" : "{\(children.count)}").foregroundStyle(.secondary))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            (key + leaf).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var key: Text { label.map { Text("\($0): ").foregroundStyle(Color(uiColor: .systemTeal)) } ?? Text("") }

    private var leaf: Text {
        switch value {
        case is NSNull: return Text("null").foregroundStyle(Color(uiColor: .systemPurple))
        case let string as String: return Text("\"\(string)\"").foregroundStyle(Color(uiColor: .systemGreen))
        case let number as NSNumber where CFGetTypeID(number) == CFBooleanGetTypeID(): return Text(number.boolValue ? "true" : "false").foregroundStyle(Color(uiColor: .systemOrange))
        case let number as NSNumber: return Text(number.stringValue).foregroundStyle(Color(uiColor: .systemOrange))
        case is [Any]: return Text("[]").foregroundStyle(.secondary)
        default: return Text("{}").foregroundStyle(.secondary)
        }
    }
}

/// A file the phone's copy of the workspace does not hold yet, fetched from my-server into a temporary file and shown in
/// Quick Look (FIL-11), as the web shows it.
struct RemoteQuickLook: View {
    let path: String
    @State private var file: Result<URL, OriError>?

    var body: some View {
        Group {
            switch file {
            case nil: ProgressView("Downloading…")
            case .success(let url): QuickLookView(url: url)
            case .failure(let error): ContentUnavailableView("Not on This iPhone", systemImage: "icloud.and.arrow.down", description: Text("Tide has not synced this file yet, and my-server could not send it: \(error.message)"))
            }
        }
        .task(id: path) { await fetch() }
    }

    private func fetch() async {
        let encoded = path.split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }
        guard let url = URL(string: PageScheme.door + "/api/fs/raw/" + encoded.joined(separator: "/")) else { return }
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw OriError(message: String(decoding: data.prefix(300), as: UTF8.self)) }
            let folder = FileManager.default.temporaryDirectory.appending(path: "ori-files/\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let local = folder.appending(path: (path as NSString).lastPathComponent)
            try data.write(to: local)
            file = .success(local)
        } catch where error.isCancellation {
        } catch {
            file = .failure((error as? OriError) ?? OriError(message: error.localizedDescription))
        }
    }
}
