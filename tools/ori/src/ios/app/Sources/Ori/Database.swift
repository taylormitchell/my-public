import SwiftUI

extension OriAPI {
    struct SQLResult: Decodable {
        let columns: [String]
        let rows: [[JSONValue]]
        let changes: Int
        let truncated: Bool
    }

    private struct SQLRequest: Encodable { let path: String; let sql: String }

    func sql(_ path: String, _ statement: String) async throws -> SQLResult {
        try JSONDecoder().decode(SQLResult.self, from: try await transport.call("/database/sql", body: JSONEncoder().encode(SQLRequest(path: path, sql: statement))))
    }
}

extension JSONValue {
    var cell: String {
        switch self {
        case .string(let s): s
        case .number(let n): n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n)
        case .bool(let b): String(b)
        case .null: "NULL"
        case .array, .object: "…"
        }
    }
}

/// A database link (LNK-20, LNK-22): its tables, the first rows of one as a grid that scrolls sideways, and a SQL box.
struct OriDatabaseView: View {
    let path: String
    private static let previewRows = 100

    @EnvironmentObject private var store: OriStore
    @State private var tables: [(name: String, rows: Int?)] = []
    @State private var selected: String?
    @State private var result: Result<OriAPI.SQLResult, OriError>?
    @State private var sql = ""
    @State private var outcome: Result<OriAPI.SQLResult, OriError>?
    @State private var running = false

    var body: some View {
        List {
            if tables.count > 1 {
                Section {
                    Picker("Table", selection: Binding(get: { selected ?? "" }, set: { selected = $0 })) {
                        ForEach(tables, id: \.name) { Text("\($0.name)\($0.rows.map { " \($0)" } ?? "")").tag($0.name) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
            }
            Section {
                grid(outcome ?? result)
            } footer: {
                if case .success(let shown)? = outcome ?? result {
                    Text(shown.columns.isEmpty ? "\(shown.changes) rows changed" : "\(shown.rows.count) rows\(shown.truncated ? " (first \(Self.previewRows))" : "")")
                }
            }
            Section("SQL") {
                TextField("select * from …", text: $sql, axis: .vertical)
                    .font(.body.monospaced())
                    .lineLimit(2 ... 6)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("sql-field")
                Button { Task { await run() } } label: { Label("Run", systemImage: "play.fill") }
                    .disabled(sql.trimmed == nil || running)
            }
        }
        .task { await loadTables() }
        .task(id: selected) { await preview() }
        .syncRefreshable { await loadTables(); await preview() }
    }

    @ViewBuilder private func grid(_ shown: Result<OriAPI.SQLResult, OriError>?) -> some View {
        switch shown {
        case nil: ProgressView()
        case .failure(let error): Text(error.message).foregroundStyle(.red)
        case .success(let data) where data.columns.isEmpty: Text("No rows returned").foregroundStyle(.secondary)
        case .success(let data):
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 10) {
                    GridRow { ForEach(data.columns.indices, id: \.self) { Text(data.columns[$0]).fontWeight(.semibold).foregroundStyle(.secondary) } }
                    ForEach(data.rows.indices, id: \.self) { index in
                        Divider()
                        GridRow { ForEach(data.rows[index].indices, id: \.self) { Text(data.rows[index][$0].cell).lineLimit(1) } }
                    }
                }
                .font(.subheadline.monospaced())
                .padding(.vertical, 6)
            }
        }
    }

    private func quote(_ name: String) -> String { "\"" + name.replacingOccurrences(of: "\"", with: "\"\"") + "\"" }

    private func loadTables() async {
        do {
            let list = try await store.api.sql(path, "select name from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by name")
            var found = list.rows.compactMap { $0.first?.cell }.map { (name: $0, rows: Int?.none) }
            for index in found.indices {
                found[index].rows = (try? await store.api.sql(path, "select count(*) from \(quote(found[index].name))"))?.rows.first?.first.flatMap { Int($0.cell) }
            }
            tables = found
            if selected == nil || !found.contains(where: { $0.name == selected }) { selected = found.first?.name }
            if found.isEmpty { result = .success(.init(columns: [], rows: [], changes: 0, truncated: false)) }
        } catch where !error.isCancellation {
            result = .failure(OriError(message: error.localizedDescription))
        } catch {}
    }

    private func preview() async {
        guard let selected else { return }
        outcome = nil
        do {
            result = .success(try await store.api.sql(path, "select * from \(quote(selected)) limit \(Self.previewRows)"))
        } catch where !error.isCancellation {
            result = .failure(OriError(message: error.localizedDescription))
        } catch {}
    }

    private func run() async {
        guard let statement = sql.trimmed else { return }
        running = true
        do {
            outcome = .success(try await store.api.sql(path, statement))
            await loadTables()
        } catch where !error.isCancellation {
            outcome = .failure(OriError(message: error.localizedDescription))
        } catch {}
        running = false
    }
}
