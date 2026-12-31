import BackgroundTasks
import SwiftUI
import UserNotifications

@main
struct OriApp: App {
    @StateObject private var workspace = Workspace()
    @StateObject private var backends = Backends()
    @AppStorage("oriBackend") private var backendName = OriBackend.rust.rawValue
    @Environment(\.scenePhase) private var scenePhase

    init() {
        Fresh.mark("launch")
        OriBackend.migrateStoredChoice()
        Telemetry.shared.log("launch", context: ["backend": OriBackend.chosen.rawValue])
        Trace.shared.start()
        UNUserNotificationCenter.current().delegate = ReminderNotifications.shared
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
                Telemetry.shared.log("foreground", context: workspace.status.telemetry.merging(["status": workspace.status.text]) { _, new in new })
                Task {
                    let work = Trace.shared.begin("work", "foreground sync")
                    await workspace.syncOnForeground()
                    Trace.shared.end(work)
                }
                ReminderNotifications.shared.reschedule()
                TodayWidgetFeed.shared.refreshSoon()
            case .background:
                scheduleRefresh()
                Telemetry.shared.log("background", context: workspace.status.telemetry)
                Telemetry.shared.flushInBackground()
                workspace.appLeftFront()
                if !workspace.status.unsent.isEmpty { Task { await workspace.sync("background") } }
            default: break
            }
        }
        .backgroundTask(.appRefresh("org.taylormitchell.ori.sync")) {
            scheduleRefresh()
            let shared = await SharedItems.shared.apply()
            let completed = await TodayWidgetFeed.shared.applyCompletions()
            await workspace.sync("background-refresh", scan: !shared.isEmpty || completed)
            await ReminderNotifications.shared.refresh()
            await TodayWidgetFeed.shared.refresh()
            await Telemetry.shared.flush()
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
                backends.syncNow = { Task { await workspace.sync("write") } }
                backends.wroteLocally = { workspace.wrote($0) }
                ReminderNotifications.shared.start(api: backends.api(.rust)) { await workspace.sync("reminders", scan: $0) }
                SharedItems.shared.start(api: backends.api(.rust))
                TodayWidgetFeed.shared.start(api: backends.api(.rust))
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
