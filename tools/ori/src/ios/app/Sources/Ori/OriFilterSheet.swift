import SwiftUI

private struct Facet: Identifiable {
    let predicate: String
    let label: String
    let count: Int?
    var id: String { predicate }
}

private struct FacetGroup: Identifiable {
    let label: String
    let facets: [Facet]
    var id: String { label }
}

private struct FacetField: Decodable {
    struct Value: Decodable { let value: String; let count: Int }
    let field: String
    let values: [Value]
}

extension OriAPI {
    private struct FacetsRequest: Encodable { let queryPath: String?; let asOf: String; let timeZone: String }
    private struct FacetsResult: Decodable { let fields: [FacetField] }
    private struct ListingUpdate: Encodable { let path: String; let field: String; let value: String? }
    private struct FilterUpdate: Encodable {
        struct Patch: Encodable { let filter: String }
        let patch: Patch
    }

    fileprivate func facets(queryPath: String?) async throws -> [FacetField] {
        let data = try await transport.call("/facets", body: JSONEncoder().encode(FacetsRequest(queryPath: queryPath, asOf: Self.today, timeZone: Self.timeZone)))
        return try JSONDecoder().decode(FacetsResult.self, from: data).fields
    }

    /// Sets a container's saved `query`, `sort` or `group` (QRY-05).
    func updateListing(_ path: String, field: String, value: String?) async throws {
        _ = try await transport.call("/listing/update", body: JSONEncoder().encode(ListingUpdate(path: path, field: field, value: value)))
    }

    func updateFilter(_ filter: String) async throws {
        _ = try await transport.call("/settings/update", body: JSONEncoder().encode(FilterUpdate(patch: .init(filter: filter))))
    }
}

/// Filter (VIS-05, QRY-05): each facet is Any, Only or Hide with how many entries it matches. On a query it edits the query's expression; elsewhere it edits the workspace filter that folds entries behind the filtered row.
struct OriFilterSheet: View {
    private enum Mode: String, CaseIterable { case any = "Any", only = "Only", hide = "Hide" }

    private static let defaultFilter = "-status:done -status:closed -status:completed"
    private static let properties: [(String, String)] = [
        ("blocked", "Blocked"), ("review", "Has Review Ask"), ("actionable", "Actionable"), ("assigned", "Has Assignee"), ("scheduled", "Has Schedule"),
        ("reminder", "Has Reminder"), ("booked", "On Calendar"), ("dot", "Dot Entries"), ("log", "Logs"),
    ]
    private static let dates: [(String, String)] = [("Scheduled Later", "schedule.from>today"), ("Due Today or Earlier", "due<=today")]

    let path: String
    @EnvironmentObject private var store: OriStore
    @Environment(\.dismiss) private var dismiss
    @State private var groups: [FacetGroup] = []
    @State private var tokens: [String] = []
    @State private var search = ""
    @State private var loading = true
    @State private var error: String?

    private var isQuery: Bool { store.listings[path]?.directory.hasQuery == true }
    private var title: String { store.label(of: path) }

    var body: some View {
        NavigationStack {
            Form {
                if loading { Section { ProgressView() } }
                let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
                ForEach(groups) { group in
                    let shown = group.facets.filter { needle.isEmpty || "\(group.label) \($0.label) \($0.predicate)".lowercased().contains(needle) }
                    if !shown.isEmpty {
                        Section {
                            ForEach(shown) { facetRow($0) }
                        } header: {
                            Text(group.label)
                        } footer: {
                            if group.label == "Active" { Text("Only shows matching items. Hide removes them.") }
                        }
                    }
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
                Section {
                    Button(isQuery ? "Clear Filter" : "Reset Filter") { tokens = isQuery ? [] : Self.defaultFilter.split(separator: " ").map(String.init) }
                }
            }
            .navigationTitle("Filter")
            .navigationSubtitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Filter facets")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Apply") { Task { await apply() } }.fontWeight(.semibold) }
            }
            .task { await load() }
        }
        .presentationDetents([.large])
    }

    private func facetRow(_ facet: Facet) -> some View {
        HStack {
            Text(facet.label)
            if let count = facet.count { Text("\(count)").foregroundStyle(.secondary) }
            Spacer()
            Picker(facet.label, selection: Binding(get: { mode(facet.predicate) }, set: { set(facet.predicate, $0) })) {
                ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .frame(width: 168)
        }
        .accessibilityElement(children: .contain)
    }

    private func mode(_ predicate: String) -> Mode {
        tokens.contains(predicate) ? .only : tokens.contains("-" + predicate) ? .hide : .any
    }

    private func set(_ predicate: String, _ mode: Mode) {
        tokens.removeAll { $0 == predicate || $0 == "-" + predicate }
        switch mode {
        case .any: break
        case .only: tokens.append(predicate)
        case .hide: tokens.append("-" + predicate)
        }
    }

    private func load() async {
        do {
            let expression: String
            if isQuery { expression = store.listings[path]?.directory.frontmatter["query"]?.string ?? "" } else { expression = try await store.api.settings().filter }
            tokens = expression.split(separator: " ").map(String.init)
            let fields = try await store.api.facets(queryPath: isQuery ? path : nil)
            let counts = Dictionary(fields.map { ($0.field, $0.values) }, uniquingKeysWith: { first, _ in first })
            func values(_ field: String, _ label: (String) -> String) -> [Facet] {
                (counts[field] ?? []).map { Facet(predicate: "\(field):\($0.value)", label: label($0.value), count: $0.count) }
            }
            let capitalized: (String) -> String = { $0.prefix(1).uppercased() + $0.dropFirst() }
            let all = [
                FacetGroup(label: "Status", facets: values("status", capitalized)),
                FacetGroup(label: "Type", facets: values("type", capitalized)),
                FacetGroup(label: "Properties", facets: Self.properties.compactMap { field, label in
                    counts[field]?.first.map { Facet(predicate: "\(field):true", label: label, count: $0.count) }
                }),
                FacetGroup(label: "Dates", facets: Self.dates.map { label, predicate in
                    Facet(predicate: predicate, label: label, count: counts["dates"]?.first { $0.value == predicate }?.count ?? 0)
                }),
            ]
            let known = Dictionary(all.flatMap(\.facets).map { ($0.predicate, $0) }, uniquingKeysWith: { first, _ in first })
            let pinned = Array(NSOrderedSet(array: tokens.map { $0.hasPrefix("-") ? String($0.dropFirst()) : $0 })).compactMap { $0 as? String }
            let active = FacetGroup(label: "Active", facets: pinned.map { known[$0] ?? Facet(predicate: $0, label: $0.replacingOccurrences(of: ":", with: ": "), count: nil) })
            groups = ([active] + all.map { FacetGroup(label: $0.label, facets: $0.facets.filter { !pinned.contains($0.predicate) }) }).filter { !$0.facets.isEmpty }
            loading = false
        } catch where error.isCancellation {
        } catch {
            self.error = error.localizedDescription
            loading = false
        }
    }

    private func apply() async {
        let value = tokens.joined(separator: " ")
        do {
            if isQuery { try await store.api.updateListing(path, field: "query", value: value) } else { try await store.api.updateFilter(value) }
            await store.refresh()
            await store.load(path)
            dismiss()
        } catch where !error.isCancellation {
            self.error = error.localizedDescription
        } catch {}
    }
}
