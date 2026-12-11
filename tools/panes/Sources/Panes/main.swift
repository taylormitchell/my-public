import AppKit
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate {
    private let wm = WindowManager(config: Config.load())
    private var registry: ActionRegistry!
    private var menu: StatusMenu!
    private var server: HTTPServer!
    private lazy var configWindow = ConfigWindowController(wm: wm)
    private let commands = Commands()
    private lazy var paneMode = PaneMode(wm: wm, commands: commands)
    private var signalSources: [DispatchSourceSignal] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        let built = (Bundle.main.executableURL.flatMap { try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date })
        Log.write("start", [
            "pid": Int(ProcessInfo.processInfo.processIdentifier),
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev",
            "built": built.map { ISO8601DateFormatter().string(from: $0) } ?? "",
        ])
        registry = ActionRegistry(wm: wm)
        menu = StatusMenu(wm: wm, registry: registry)
        wm.onChange = { [weak self] in self?.menu.updateIcon() }
        wm.onOpenConfig = { [weak self] in self?.openConfig() }
        wm.onTogglePaneMode = { [weak self] in self?.paneMode.toggle() }
        commands.beforeRun = { [weak self] in self?.paneMode.close(refocus: true) }
        Hotkeys.register(registry.actions)
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume()
            signalSources.append(source)
        }
        let api = API(wm: wm, registry: registry, commands: commands)
        server = HTTPServer(port: 7383) { api.handle($0) }
        server.start()
        registerLoginItem()
        startWhenTrusted()
    }

    private func registerLoginItem() {
        let key = "registeredLoginItem"
        let service = SMAppService.mainApp
        if !UserDefaults.standard.bool(forKey: key) {
            do {
                try service.register()
                UserDefaults.standard.set(true, forKey: key)
            } catch {
                Log.write("login-item.failed", ["error": "\(error)"])
            }
        }
        let status: String
        switch service.status {
        case .enabled: status = "enabled"
        case .requiresApproval: status = "requiresApproval"
        case .notRegistered: status = "notRegistered"
        case .notFound: status = "notFound"
        @unknown default: status = "unknown"
        }
        Log.write("login-item", ["status": status])
    }

    func applicationWillTerminate(_ notification: Notification) {
        wm.restoreParked()
        Log.write("quit")
        Log.flush()
    }

    private func openConfig() {
        configWindow.show()
    }

    private func startWhenTrusted() {
        if isAccessibilityTrusted(prompt: true) {
            wm.start()
            return
        }
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] timer in
            guard isAccessibilityTrusted(prompt: false) else { return }
            timer.invalidate()
            self?.wm.start()
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
