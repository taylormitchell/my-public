import SwiftUI

/// What the local server costs on this device: every request's time as the screens saw it (queue wait, the engine and the bridge), and each index build or walk. `OriTimingsView` shows them and `-oriBench 1` runs a fixed scenario and writes `Documents/ori-timings.json`.
final class Timings: @unchecked Sendable {
    static let shared = Timings()

    struct Stat: Codable, Identifiable {
        let label: String
        let n: Int
        let p50: Double
        let p95: Double
        let max: Double
        var id: String { label }
    }

    struct Build: Codable, Identifiable {
        let mode: String
        let seconds: Double
        let error: String?
        var id: String { "\(mode)-\(seconds)" }
    }

    private let lock = NSLock()
    private var samples: [String: [Double]] = [:]
    private var recorded: [Build] = []

    func record(_ label: String, since start: DispatchTime) {
        record(label, Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6)
    }

    func record(_ label: String, _ milliseconds: Double) {
        lock.lock()
        samples[label, default: []].append(milliseconds)
        if samples[label]!.count > 1000 { samples[label]!.removeFirst(500) }
        lock.unlock()
    }

    func recordBuild(mode: String, seconds: Double, error: String?) {
        lock.lock()
        recorded.append(Build(mode: mode, seconds: seconds, error: error))
        lock.unlock()
    }

    var builds: [Build] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }

    var stats: [Stat] {
        lock.lock()
        defer { lock.unlock() }
        return samples.map { Self.stat($0.key, $0.value) }.sorted { $0.label < $1.label }
    }

    static func stat(_ label: String, _ values: [Double]) -> Stat {
        let sorted = values.sorted()
        let at = { (p: Double) in sorted[min(sorted.count - 1, Int(p * Double(sorted.count)))] }
        return Stat(label: label, n: sorted.count, p50: at(0.5), p95: at(0.95), max: sorted.last ?? 0)
    }
}

/// The fixed scenario behind `-oriBench 1` and the Run button: the interactions the screens make most, against the real workspace, on each local engine, with one scratch todo under `drawer/ori-ios-test/` that it completes and reopens.
enum Benchmark {
    struct Report: Codable {
        let date: String
        let device: String
        let builds: [Timings.Build]
        let requests: [Timings.Stat]
    }

    /// The scenario on the Rust engine over the replica, rows labelled `rust:`; the page rows are built by `ori-view` from the listing.
    @MainActor
    static func run(_ backends: Backends) async -> [Timings.Stat] {
        var results: [Timings.Stat] = []
        func body(_ fields: [String: Any]) -> Data { (try? JSONSerialization.data(withJSONObject: fields)) ?? Data() }
        let when: [String: Any] = ["asOf": OriAPI.today, "timeZone": OriAPI.timeZone]
        let engines: [(name: String, backend: OriBackend)] = [("rust", .rust)]

        func time(_ label: String, runs: Int, _ run: () async throws -> Void) async {
            var samples: [Double] = []
            var failed = 0
            var reason = ""
            for _ in 0..<runs {
                let start = DispatchTime.now()
                do { try await run() } catch { failed += 1; reason = "\(error)" }
                samples.append(Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6)
            }
            results.append(Timings.stat(failed > 0 ? "\(label) [\(failed) failed: \(reason.prefix(50))]" : label, samples))
        }

        for (name, backend) in engines {
            let transport = backends.transport(backend)
            func list(_ path: String) async throws { _ = try await transport.call("/list", body: body(["path": path, "includeHidden": true].merging(when) { $1 })) }
            try? await list("")
            if let opened = backends.rust?.openToFirstReply { results.append(Timings.stat("\(name): open to first reply", [opened])) }
            await time("\(name): list root", runs: 30) { try await list("") }
            await time("\(name): list areas/home", runs: 30) { try await list("areas/home") }
            await time("\(name): list large folder (drawer)", runs: 15) { try await list("drawer") }
            await time("\(name): list saved query (views/today)", runs: 15) { try await list("views/today") }
            await time("\(name): search", runs: 15) { _ = try await transport.call("/search", body: body(["query": "ori", "limit": 40])) }
            // Made here, just before it is used: a pull-only device (`-oriTideMode follow`) takes a local write away at its next sync.
            guard let todo = await scratchTodo(transport) else { continue }
            await time("\(name): get todo", runs: 30) { _ = try await transport.call("/get", body: body(["path": todo])) }
            let api = OriAPI(transport: transport)
            for path in ["drawer", "areas/home"] {
                await time("\(name): page rows \(path), first build (reads, decode, build)", runs: 15) {
                    let store = OriStore(api: api, host: "bench")
                    await store.open(path)
                    _ = store.rows(path)
                }
                let shown = OriStore(api: api, host: "bench")
                await shown.open(path)
                await time("\(name): page rows \(path), revisit unchanged (open, build)", runs: 15) {
                    await shown.open(path)
                    _ = shown.rows(path)
                }
            }
            guard let many = try? await ManyEntries(inner: transport, body: body(["path": "drawer", "includeHidden": true].merging(when) { $1 })) else { continue }
            await time("\(name): page rows 3,000 entries, first build (reads, decode, build)", runs: 5) {
                let store = OriStore(api: OriAPI(transport: many), host: "bench")
                await store.open("drawer")
                _ = store.rows("drawer")
            }
            let shown = OriStore(api: OriAPI(transport: many), host: "bench")
            await shown.open("drawer")
            await time("\(name): page rows 3,000 entries, unchanged (build)", runs: 15) { _ = shown.rows("drawer") }
            await time("\(name): page rows 3,000 entries, revisit unchanged (open, build)", runs: 15) {
                await shown.open("drawer")
                _ = shown.rows("drawer")
            }
            var complete: [Double] = []
            var reopen: [Double] = []
            for _ in 0..<10 {
                for completed in [true, false] {
                    let start = DispatchTime.now()
                    do { _ = try await transport.call("/todo/complete", body: body(["path": todo, "completed": completed].merging(when) { $1 })) } catch { results.append(Timings.stat("\(name): complete failed \(error)".prefix(90).description, [0])) }
                    let elapsed = Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6
                    if completed { complete.append(elapsed) } else { reopen.append(elapsed) }
                }
            }
            results.append(Timings.stat("\(name): complete", complete))
            results.append(Timings.stat("\(name): reopen", reopen))
            var removed: [Double] = []
            var restored: [Double] = []
            for _ in 0..<5 {
                let start = DispatchTime.now()
                let removal: [String: Any]?
                do { removal = (try JSONSerialization.jsonObject(with: await transport.call("/remove", body: body(["paths": [todo]])))) as? [String: Any] } catch { results.append(Timings.stat("\(name): remove failed \(todo) \(error)".prefix(110).description, [0])); break }
                removed.append(Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6)
                guard let id = (removal?["records"] as? [[String: Any]])?.first?["id"] as? String else { break }
                let undo = DispatchTime.now()
                _ = try? await transport.call("/trash/restore", body: body(["ids": [id]]))
                restored.append(Double(DispatchTime.now().uptimeNanoseconds - undo.uptimeNanoseconds) / 1e6)
            }
            if !removed.isEmpty { results.append(Timings.stat("\(name): remove", removed)) }
            if !restored.isEmpty { results.append(Timings.stat("\(name): undo remove (trash restore)", restored)) }
            if backend == .rust {
                var undone: [Double] = []
                for _ in 0..<10 {
                    _ = try? await transport.call("/todo/complete", body: body(["path": todo, "completed": true].merging(when) { $1 }))
                    let latest = (try? JSONSerialization.jsonObject(with: await transport.call("/history/latest", body: Data("{}".utf8)))) as? [String: Any]
                    guard let receipt = (latest?["receipt"] as? [String: Any])?["id"] as? String else { break }
                    let start = DispatchTime.now()
                    _ = try? await transport.call("/history/undo", body: body(["receiptId": receipt]))
                    undone.append(Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6)
                }
                if !undone.isEmpty { results.append(Timings.stat("rust: undo complete (history)", undone)) }
            }
        }
        return results
    }

    /// One todo the scenario completes and reopens, kept between runs under `drawer/ori-ios-test/` so nothing is created or removed each time.
    private static func scratchTodo(_ transport: OriTransport) async -> String? {
        let key = "oriBenchTodo"
        for known in [UserDefaults.standard.string(forKey: key), "drawer/ori-ios-test/timings-scenario-todo"].compactMap({ $0 }) {
            if (try? await transport.call("/get", body: Data("{\"path\":\"\(known)\"}".utf8))) != nil { return known }
        }
        let body = (try? JSONSerialization.data(withJSONObject: ["title": "Timings scenario todo", "parentPath": "drawer/ori-ios-test"])) ?? Data()
        let created = (try? JSONSerialization.jsonObject(with: (try? await transport.call("/todo/create", body: body)) ?? Data())) as? [String: Any]
        guard let path = (created?["item"] as? [String: Any])?["path"] as? String ?? created?["path"] as? String else { return nil }
        UserDefaults.standard.set(path, forKey: key)
        return path
    }

    static func write(_ requests: [Timings.Stat]) {
        let report = Report(date: ISO8601DateFormatter().string(from: Date()), device: UIDevice.current.model, builds: Timings.shared.builds, requests: requests)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(report) else { return }
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("ori-timings.json")
        try? data.write(to: file)
        print("ORI-TIMINGS \(String(decoding: data, as: UTF8.self))")
    }
}

/// Settings > This iPhone: the local index's state and the timings the server has recorded on this device.
struct OriTimingsView: View {
    let backends: Backends
    @ObservedObject private var index = LocalIndexState.shared
    @State private var live = Timings.shared.stats
    @State private var scenario: [Timings.Stat] = []
    @State private var running = false

    var body: some View {
        Form {
            Section("Index") {
                if let since = index.building {
                    TimelineView(.periodic(from: since, by: 1)) { context in
                        LabeledContent("Building", value: "\(Int(context.date.timeIntervalSince(since))) s")
                    }
                } else {
                    LabeledContent("State", value: index.error ?? (index.ready ? "Ready" : "Starting"))
                }
                ForEach(Timings.shared.builds) { build in
                    LabeledContent(build.mode, value: build.error ?? String(format: "%.1f s", build.seconds))
                }
                Button("Rebuild index") { backends.rust?.rebuildIndex() }
            }
            Section("Scenario") {
                Button(running ? "Running…" : "Run scenario") { Task { await run() } }.disabled(running)
                ForEach(scenario) { row($0) }
            }
            Section("Requests since launch") {
                ForEach(live) { row($0) }
            }
        }
        .navigationTitle("Timings")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            while !Task.isCancelled {
                live = Timings.shared.stats
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func row(_ stat: Timings.Stat) -> some View {
        LabeledContent(stat.label) {
            Text(String(format: "%.0f / %.0f ms  ×%d", stat.p50, stat.p95, stat.n)).monospacedDigit()
        }
    }

    private func run() async {
        running = true
        scenario = await Benchmark.run(backends)
        Benchmark.write(scenario)
        running = false
    }
}

/// The `drawer` listing repeated under new names until it holds about 3,000 entries, as the real drawer does, answering `/list` of `drawer`.
private struct ManyEntries: OriTransport {
    let inner: OriTransport
    let listing: Data

    init(inner: OriTransport, body: Data) async throws {
        guard var json = try JSONSerialization.jsonObject(with: try await inner.call("/list", body: body)) as? [String: Any], let entries = json["entries"] as? [[String: Any]], !entries.isEmpty else { throw OriError(message: "no entries", status: nil) }
        json["entries"] = (0..<(3000 / entries.count + 1)).flatMap { copy in
            entries.map { entry in
                var entry = entry
                entry["path"] = "\(entry["path"] as? String ?? "")-\(copy)"
                entry["name"] = "\(entry["name"] as? String ?? "")-\(copy)"
                return entry
            }
        }
        self.inner = inner
        listing = try JSONSerialization.data(withJSONObject: json)
    }

    var host: String { inner.host }
    func get(_ operation: String) async throws -> Data { try await inner.get(operation) }

    func call(_ operation: String, body: Data) async throws -> Data {
        if operation == "/list", (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["path"] as? String == "drawer" { return listing }
        return try await inner.call(operation, body: body)
    }
}
