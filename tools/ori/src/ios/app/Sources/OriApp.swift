import BackgroundTasks
import SwiftUI

@main
struct OriApp: App {
    @StateObject private var workspace = Workspace()
    @StateObject private var backends = Backends()
    @AppStorage("oriBackend") private var backendName = OriBackend.rust.rawValue
    @Environment(\.scenePhase) private var scenePhase

    init() {
        Fresh.mark("launch")
        OriBackend.migrateStoredChoice()
    }

    var body: some Scene {
        WindowGroup {
            if let mockup = UserDefaults.standard.string(forKey: "mockup") {
                Mockup(name: mockup)
            } else {
                app
            }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                Fresh.mark("foreground")
                Task { await workspace.syncOnForeground() }
            case .background: scheduleRefresh()
            default: break
            }
        }
        .backgroundTask(.appRefresh("org.taylormitchell.ori.sync")) {
            scheduleRefresh()
            await workspace.sync()
        }
    }

    private var app: some View {
        let backend = OriBackend(rawValue: backendName) ?? .rust
        return OriRoot(api: backends.api(backend))
            .id(backend)
            .environmentObject(workspace)
            .environmentObject(backends)
            .task {
                workspace.onSynced = { backends.workspaceSynced(changed: $0) }
                backends.syncNow = { Task { await workspace.sync() } }
                if UserDefaults.standard.bool(forKey: "oriBench") { await runBenchmark() }
            }
    }

    /// `-oriBench 1`: once the replica has synced and the index is built, runs the scenario on the Rust engine and writes Documents/ori-timings.json.
    private func runBenchmark() async {
        try? await Task.sleep(for: .seconds(3))
        let index = LocalIndexState.shared
        while workspace.syncing || index.building != nil || !index.ready { try? await Task.sleep(for: .seconds(1)) }
        Benchmark.write(await Benchmark.run(backends))
    }

    private func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: "org.taylormitchell.ori.sync")
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}
