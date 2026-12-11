import AppKit
import ApplicationServices
import Combine
import PanesCore

struct LiveWindow {
    let element: AXUIElement
    let pid: pid_t
    let info: WindowInfo
    let frame: CGRect
}

private let axCallback: AXObserverCallback = { _, _, _, refcon in
    guard let refcon else { return }
    Unmanaged<WindowManager>.fromOpaque(refcon).takeUnretainedValue().schedule()
}

private let appNotifications = [kAXWindowCreatedNotification, kAXFocusedWindowChangedNotification]

private let windowNotifications = [
    kAXUIElementDestroyedNotification,
    kAXWindowMovedNotification,
    kAXWindowResizedNotification,
    kAXWindowMiniaturizedNotification,
    kAXWindowDeminiaturizedNotification,
    kAXTitleChangedNotification,
]

private struct ParkSpot {
    let target: CGPoint
    let landed: CGPoint
}

private struct Snapshot {
    var apps: [WindowID: String] = [:]
    var places: [WindowID: [WorkspaceID: PaneID]] = [:]
    var parked: Set<WindowID> = []
    var current: WorkspaceID = 0
    var names: [WorkspaceID: String] = [:]

    init() {}

    init(_ model: Model) {
        apps = model.windows.mapValues(\.app)
        for workspace in model.workspaces {
            names[workspace.id] = workspace.name
            for pane in workspace.root.panes {
                for id in pane.windows { places[id, default: [:]][workspace.id] = pane.id }
            }
        }
        parked = Set(model.unassigned.filter(model.isParked))
        current = model.current
    }

    func places(of id: WindowID) -> [String] {
        (places[id] ?? [:]).sorted { $0.key < $1.key }.map { "\($0.key):\($0.value)" }
    }
}

final class WindowManager: ObservableObject {
    let config: Config
    private(set) var model: Model
    private(set) var active = false
    var holdsFocus = false
    var onChange: (() -> Void)?
    var onOpenConfig: (() -> Void)?
    var onTogglePaneMode: (() -> Void)?

    private var live: [WindowID: LiveWindow] = [:]
    private var observers: [pid_t: AXObserver] = [:]
    private var observedWindows = Set<WindowID>()
    private var expected: [WindowID: CGRect] = [:]
    private var parkSpots: [WindowID: ParkSpot] = [:]
    private var staleFocus: [WindowID: pid_t] = [:]
    private var redirectedFocus: WindowID?
    private var lastTops: [WindowID] = []
    private var mouseDown = false
    private var dragCandidate: WindowID?
    private var lastClick: (time: Date, point: CGPoint)?
    private var ownActivation: (pid: pid_t, time: Date)?
    private var activated: pid_t?
    private var lastDragCheck = Date.distantPast
    private let dropOverlay = DropOverlay()
    private var needsStackFix = false
    private var pending: DispatchWorkItem?
    private var sleeping = false
    private var wakeCount = 0
    private var lastSnapshot = Snapshot()
    private var kept: Set<WindowID> = []
    private let ownPid = ProcessInfo.processInfo.processIdentifier

    init(config: Config) {
        self.config = config
        model = Model(fractions: [config.leftFraction, 1 - config.leftFraction])
    }

    var screenFrame: CGRect {
        let primary = NSScreen.screens[0]
        let visible = primary.visibleFrame
        return CGRect(x: visible.minX, y: primary.frame.height - visible.maxY, width: visible.width, height: visible.height)
    }

    func start() {
        guard !active else { return }
        active = true
        installWorkspaceNotifications()
        installMouseMonitor()
        attachAll()
        if let saved = StateStore.load(Model.self) { model = saved }
        lastSnapshot = Snapshot(model)
        let panes = model.panes
        let firstPane = panes[0].id
        let lastPane = panes[panes.count - 1].id
        refresh(placing: { [config] info in config.isLeft(app: info.app) ? firstPane : lastPane })
        commit(fixStacking: true)
        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            self?.attachAll()
            self?.reconcile()
        }
    }

    func schedule(fixStacking: Bool = false) {
        needsStackFix = needsStackFix || fixStacking
        pending?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.reconcile() }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: work)
    }

    private func reconcile() {
        guard active, !sleeping else { return }
        if mouseDown && NSEvent.pressedMouseButtons & 1 == 0 { mouseDown = false }
        refresh()
        guard !mouseDown else { return }
        commit(fixStacking: needsStackFix)
    }

    func refresh(placing: ((WindowInfo) -> PaneID?)? = nil) {
        guard active else { return }
        let found = scan()
        live = Dictionary(found.map { ($0.info.id, $0) }, uniquingKeysWith: { first, _ in first })
        let alive = windowServerIDs()
        logKept(missing: Set(model.windows.keys).subtracting(live.keys), alive: alive)
        model.sync(found.map(\.info), alive: alive, placing: placing ?? { _ in nil })
        observe(found)
        staleFocus = staleFocus.filter { model.isParked($0.key) }
        if let id = focusedWindowID() {
            let pid = live[id]?.pid
            if let pid { staleFocus = staleFocus.filter { $0.value != pid || $0.key == id } }
            if model.isParked(id), let pid, let here = found.first(where: { $0.pid == pid && model.paneID(containing: $0.info.id) != nil }) {
                Log.write("focus.redirect", ["from": id, "to": here.info.id, "app": here.info.app])
                model.focus(here.info.id)
                redirectedFocus = here.info.id
            } else if model.isParked(id) && parkSpots[id] != nil && staleFocus[id] == nil {
                Log.write("focus.reveal", ["id": id, "app": live[id]?.info.app ?? ""])
                model.reveal(id)
            } else {
                model.focus(id)
            }
        }
        if let pid = activated {
            activated = nil
            model.activate(frontToBack(pid: pid))
        }
        logChanges("scan")
    }

    private func frontToBack(pid: pid_t) -> [WindowID] {
        let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
        return list.filter { $0[kCGWindowOwnerPID as String] as? Int == Int(pid) }.compactMap { $0[kCGWindowNumber as String] as? Int }
    }

    private func noteActivation(_ app: NSRunningApplication?) {
        guard let pid = app?.processIdentifier, pid != ownPid else { return }
        if let own = ownActivation, own.pid == pid, Date().timeIntervalSince(own.time) < 1 { return }
        if let click = lastClick, Date().timeIntervalSince(click.time) < 1,
            live.values.contains(where: { $0.pid == pid && $0.frame.contains(click.point) })
        {
            return
        }
        activated = pid
    }

    private func logKept(missing: Set<WindowID>, alive: Set<WindowID>) {
        let nowKept = missing.intersection(alive)
        for id in nowKept.subtracting(kept) {
            Log.write("window.kept", ["id": id, "app": model.windows[id]?.app ?? "", "reason": "window server lists it, AX scan missed it"])
        }
        for id in kept.subtracting(nowKept) where live[id] != nil {
            Log.write("window.back", ["id": id, "app": model.windows[id]?.app ?? ""])
        }
        kept = nowKept
    }

    private func logChanges(_ why: String) {
        let old = lastSnapshot
        let now = Snapshot(model)
        lastSnapshot = now
        var added = 0, removed = 0, moved = 0
        for (id, app) in now.apps where old.apps[id] == nil {
            added += 1
            Log.write("window.added", ["id": id, "app": app, "title": model.windows[id]?.title ?? "", "places": now.places(of: id), "why": why])
        }
        for (id, app) in old.apps where now.apps[id] == nil {
            removed += 1
            Log.write("window.removed", ["id": id, "app": app, "places": old.places(of: id), "why": why])
        }
        for (id, app) in now.apps where old.apps[id] != nil && old.places[id] ?? [:] != now.places[id] ?? [:] {
            moved += 1
            Log.write("window.moved", ["id": id, "app": app, "from": old.places(of: id), "to": now.places(of: id), "why": why])
        }
        for id in now.parked.subtracting(old.parked) { Log.write("window.parked", ["id": id, "app": now.apps[id] ?? "", "why": why]) }
        for id in old.parked.subtracting(now.parked) where now.apps[id] != nil {
            Log.write("window.unparked", ["id": id, "app": now.apps[id] ?? "", "why": why])
        }
        for (id, name) in now.names where old.names[id] == nil { Log.write("workspace.created", ["id": id, "name": name]) }
        for (id, name) in old.names where now.names[id] == nil { Log.write("workspace.deleted", ["id": id, "name": name]) }
        for (id, name) in now.names where old.names[id] != nil && old.names[id] != name {
            Log.write("workspace.renamed", ["id": id, "from": old.names[id] ?? "", "to": name])
        }
        if now.current != old.current {
            Log.write("workspace.switched", ["from": old.names[old.current] ?? "", "to": now.names[now.current] ?? "", "id": now.current])
        }
        if added + removed + moved > 0 {
            Log.write("reconcile", ["why": why, "added": added, "removed": removed, "moved": moved, "windows": now.apps.count])
        }
    }

    func perform(_ change: (inout Model) -> WindowID?) {
        guard active else { return }
        refresh()
        let target = change(&model)
        commit(focus: target, fixStacking: true)
    }

    func commit(focus target: WindowID? = nil, fixStacking: Bool = false) {
        needsStackFix = false
        applyVisibility()
        applyFrames()
        raiseTops(force: fixStacking)
        if let target = target ?? redirectedFocus { focus(target) }
        redirectedFocus = nil
        logChanges("commit")
        StateStore.save(model)
        objectWillChange.send()
        onChange?()
    }

    func focus(_ id: WindowID) {
        guard !holdsFocus, let window = live[id] else { return }
        window.element.raise()
        window.element.set(kAXMainAttribute, kCFBooleanTrue)
        window.element.set(kAXFocusedAttribute, kCFBooleanTrue)
        ownActivation = (window.pid, Date())
        AXUIElementCreateApplication(window.pid).set(kAXFrontmostAttribute, kCFBooleanTrue)
        NSRunningApplication(processIdentifier: window.pid)?.activate(options: [.activateIgnoringOtherApps])
    }

    func switchWorkspace(_ id: WorkspaceID) {
        perform { try? $0.switchWorkspace(id) }
    }

    func switchWorkspace(number: Int) {
        perform { model in
            guard model.workspaces.indices.contains(number - 1) else { return nil }
            return try? model.switchWorkspace(model.workspaces[number - 1].id)
        }
    }

    func cycleWorkspace(step: Int) {
        perform { $0.cycleWorkspace(step: step) }
    }

    func newWorkspace(name: String? = nil) {
        perform { model in (try? model.createWorkspace(name: name)).flatMap { try? model.switchWorkspace($0) } }
    }

    func renameWorkspace(_ id: WorkspaceID, name: String) {
        perform { try? $0.renameWorkspace(id, name: name); return nil }
    }

    func deleteWorkspace(_ id: WorkspaceID) {
        perform { try? $0.deleteWorkspace(id) }
    }

    func moveWorkspace(_ id: WorkspaceID, to index: Int) {
        perform { try? $0.moveWorkspace(id, to: index); return nil }
    }

    func focusAndRaise(_ id: WindowID) -> Bool {
        refresh()
        guard live[id] != nil else { return false }
        model.reveal(id)
        commit(focus: id, fixStacking: true)
        return true
    }

    private func applyVisibility() {
        for id in model.panes.flatMap(\.windows) {
            guard let window = live[id], !window.info.visible else { continue }
            window.element.set(kAXMinimizedAttribute, kCFBooleanFalse)
            NSRunningApplication(processIdentifier: window.pid)?.unhide()
        }
    }

    private func applyFrames() {
        let target = model.windowFrames(in: Rect(screenFrame))
        expected = [:]
        for (id, rect) in target {
            guard let window = live[id] else { continue }
            let goal = CGRect(rect)
            if let current = window.element.frame, !current.isClose(to: goal) {
                window.element.setFrame(goal)
            }
            expected[id] = window.element.frame ?? goal
        }
        applyParked()
    }

    private func applyParked() {
        let origin = CGPoint(x: screenFrame.maxX - 1, y: screenFrame.maxY - 1)
        let ids = model.parkedWindows
        parkSpots = parkSpots.filter { ids.contains($0.key) }
        for id in ids {
            guard let window = live[id], window.info.visible, let current = window.element.frame?.origin else { continue }
            if let spot = parkSpots[id], spot.target == origin, current.isClose(to: spot.landed) { continue }
            if parkSpots[id] == nil, focusedWindowID(pid: window.pid) == id { staleFocus[id] = window.pid }
            if !current.isClose(to: origin) { window.element.setPosition(origin) }
            parkSpots[id] = ParkSpot(target: origin, landed: window.element.frame?.origin ?? origin)
        }
    }

    func restoreParked() {
        let area = screenFrame
        for id in model.parkedWindows {
            guard let window = live[id], let size = window.element.frame?.size else { continue }
            window.element.setPosition(CGPoint(x: max(area.minX, area.midX - size.width / 2), y: max(area.minY, area.midY - size.height / 2)))
        }
    }

    private func raiseTops(force: Bool) {
        let tops = model.shownPanes.compactMap(\.windows.first)
        defer { lastTops = tops }
        guard force || tops != lastTops else { return }
        let focused = model.focusedWindow
        for id in tops where id != focused { live[id]?.element.raise() }
        if let focused, tops.contains(focused) { live[focused]?.element.raise() }
    }

    private func scan() -> [LiveWindow] {
        var result: [LiveWindow] = []
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app.processIdentifier != ownPid {
            let element = AXUIElementCreateApplication(app.processIdentifier)
            AXUIElementSetMessagingTimeout(element, 0.5)
            let name = app.localizedName ?? ""
            var ref: CFTypeRef?
            let status = AXUIElementCopyAttributeValue(element, kAXWindowsAttribute as CFString, &ref)
            guard status == .success, let windows = ref as? [AXUIElement] else {
                let fields: [String: Any] = ["app": name, "pid": Int(app.processIdentifier), "code": Int(status.rawValue), "timeout": status == .cannotComplete]
                Log.write("ax.error", fields, throttle: "ax-\(app.processIdentifier)")
                continue
            }
            let bundleId = app.bundleIdentifier ?? ""
            for window in windows {
                guard window.string(kAXRoleAttribute) == kAXWindowRole, let id = window.windowID, let frame = window.frame else { continue }
                let standard = window.string(kAXSubroleAttribute) == kAXStandardWindowSubrole
                let fullScreen = window.bool("AXFullScreen") ?? false
                let floats = !standard || fullScreen || !window.isSettable(kAXSizeAttribute) || config.floats(app: name, bundleId: bundleId)
                let minimized = window.bool(kAXMinimizedAttribute) ?? false
                let info = WindowInfo(
                    id: id,
                    app: name,
                    title: window.string(kAXTitleAttribute) ?? "",
                    bundleId: bundleId,
                    autoFloat: floats,
                    visible: !minimized && !app.isHidden
                )
                result.append(LiveWindow(element: window, pid: app.processIdentifier, info: info, frame: frame))
            }
        }
        return result
    }

    private func windowServerIDs() -> Set<WindowID> {
        let list = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] ?? []
        let ids = Set(list.compactMap { $0[kCGWindowNumber as String] as? Int })
        guard ids.isEmpty else { return ids }
        Log.write("windowserver.empty", [:], throttle: "windowserver-empty")
        return Set(model.windows.keys)
    }

    private func focusedWindowID() -> WindowID? {
        guard let app = NSWorkspace.shared.frontmostApplication, app.processIdentifier != ownPid else { return nil }
        return focusedWindowID(pid: app.processIdentifier)
    }

    private func focusedWindowID(pid: pid_t) -> WindowID? {
        let element = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(element, 0.5)
        guard let window: AXUIElement = element.attribute(kAXFocusedWindowAttribute) else { return nil }
        return window.windowID
    }

    private func attachAll() {
        for app in NSWorkspace.shared.runningApplications { attach(app) }
    }

    private func attach(_ app: NSRunningApplication) {
        let pid = app.processIdentifier
        guard app.activationPolicy == .regular, pid != ownPid, observers[pid] == nil else { return }
        var created: AXObserver?
        guard AXObserverCreate(pid, axCallback, &created) == .success, let observer = created else { return }
        let element = AXUIElementCreateApplication(pid)
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        for name in appNotifications { AXObserverAddNotification(observer, element, name as CFString, refcon) }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        observers[pid] = observer
    }

    private func observe(_ found: [LiveWindow]) {
        observedWindows.formIntersection(found.map(\.info.id))
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        for window in found where !observedWindows.contains(window.info.id) {
            guard let observer = observers[window.pid] else { continue }
            for name in windowNotifications { AXObserverAddNotification(observer, window.element, name as CFString, refcon) }
            observedWindows.insert(window.info.id)
        }
    }

    private func installWorkspaceNotifications() {
        let center = NSWorkspace.shared.notificationCenter
        let plain: [NSNotification.Name] = [
            NSWorkspace.didHideApplicationNotification,
            NSWorkspace.didUnhideApplicationNotification,
            NSWorkspace.activeSpaceDidChangeNotification,
            NSApplication.didChangeScreenParametersNotification,
        ]
        for name in plain {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.schedule() }
        }
        let asleep: [NSNotification.Name] = [
            NSWorkspace.willSleepNotification,
            NSWorkspace.screensDidSleepNotification,
            NSWorkspace.sessionDidResignActiveNotification,
        ]
        let awake: [NSNotification.Name] = [
            NSWorkspace.didWakeNotification,
            NSWorkspace.screensDidWakeNotification,
            NSWorkspace.sessionDidBecomeActiveNotification,
        ]
        for name in asleep {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Log.write("pause", ["notification": name.rawValue])
                self?.sleeping = true
                self?.wakeCount += 1
            }
        }
        for name in awake {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                guard let self else { return }
                self.wakeCount += 1
                let count = self.wakeCount
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                    guard let self, self.wakeCount == count else { return }
                    Log.write("resume", ["notification": name.rawValue])
                    self.sleeping = false
                    self.schedule()
                }
            }
        }
        center.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            self?.noteActivation(note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
            self?.schedule(fixStacking: true)
        }
        center.addObserver(forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { [weak self] note in
            if let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication { self?.attach(app) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self?.schedule() }
        }
        center.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            if let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication {
                self?.observers[app.processIdentifier] = nil
            }
            self?.schedule()
        }
    }

    private func installMouseMonitor() {
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self else { return }
            switch event.type {
            case .leftMouseDown:
                self.mouseDown = true
                let point = self.mousePoint
                self.lastClick = (Date(), point)
                let frames = self.model.paneFrames(in: Rect(self.screenFrame))
                self.dragCandidate = self.model.shownPanes.first { frames[$0.id]?.contains(x: point.x, y: point.y) == true }?.windows.first
            case .leftMouseDragged:
                self.trackDrag()
            default:
                self.mouseDown = false
                self.dragCandidate = nil
                self.dropOverlay.hide()
                self.finishDrag()
            }
        }
    }

    private var mousePoint: CGPoint {
        let mouse = NSEvent.mouseLocation
        return CGPoint(x: mouse.x, y: NSScreen.screens[0].frame.height - mouse.y)
    }

    private func trackDrag() {
        guard let id = dragCandidate, Date().timeIntervalSince(lastDragCheck) > 0.03 else { return }
        lastDragCheck = Date()
        guard let was = expected[id], let frame = live[id]?.element.frame,
            !frame.origin.isClose(to: was.origin), frame.size.isClose(to: was.size)
        else { return dropOverlay.hide() }
        let point = mousePoint
        dropOverlay.show(model.dropTarget(for: id, x: point.x, y: point.y, in: Rect(screenFrame))?.frame)
    }

    private func finishDrag() {
        refresh()
        let area = Rect(screenFrame)
        let point = mousePoint
        for (id, window) in live {
            guard let was = expected[id], let pane = model.paneID(containing: id), !window.frame.isClose(to: was) else { continue }
            let frame = window.frame
            let resized = abs(frame.width - was.width) > 2 || abs(frame.height - was.height) > 2
            if resized {
                Log.write("drag.resize", ["id": id, "app": window.info.app, "pane": pane])
                if abs(frame.minX - was.minX) > 2 { model.moveEdge(of: pane, .left, to: frame.minX, in: area) }
                if abs(frame.maxX - was.maxX) > 2 { model.moveEdge(of: pane, .right, to: frame.maxX, in: area) }
                if abs(frame.minY - was.minY) > 2 { model.moveEdge(of: pane, .up, to: frame.minY, in: area) }
                if abs(frame.maxY - was.maxY) > 2 { model.moveEdge(of: pane, .down, to: frame.maxY, in: area) }
            } else if let target = model.dropTarget(for: id, x: point.x, y: point.y, in: area) {
                Log.write("drag.drop", ["id": id, "app": window.info.app, "from": pane, "to": target.pane, "zone": target.zone.name])
                try? model.drop(id, on: target)
            }
        }
        commit(fixStacking: true)
    }
}
