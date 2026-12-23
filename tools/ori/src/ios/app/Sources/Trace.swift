import Foundation
import Network
import os
import UIKit

/// What the app does, a line per step, always: what was tapped and shown, each read, write and request with how long it took and how it ended, what is still running, and the state the app and the phone were in. It exists for the problem nobody foresaw, so it records whatever happens rather than waiting for a known fault. `Telemetry` keeps the lines on disk and sends them; `bun run --cwd tools/telemetry timeline ori --at 4:31pm --device ios` prints them.
///
/// Names and numbers only: paths, routes, command ids and error messages, never what a note, a title being typed or a search says.
final class Trace: @unchecked Sendable {
    static let shared = Trace()
    /// The page read the current task is making, so the engine can record its steps against it.
    @TaskLocal static var reading: Int?

    private struct Work { let kind: String; let name: String; let began: Int; let beganAwake: Int; var step: String?; var stepAwake: Int; var steps: [String] = []; var reports = 0
        var described: String { "\(kind) \(name)\(step.map { " (\($0))" } ?? "")" }
    }
    private struct Page { var seen: PageSeen; var since: Int; var reports = 0 }
    private struct Quiet { var count = 0; var longest = 0 }

    /// How long work runs, or a page stays blank, before it is noted while it still is.
    private static let marks = [2_000, 10_000, 30_000, 120_000]
    /// Work so frequent that a line each would bury the rest: counted once a minute unless it is slow or fails.
    private static let routine: Set<String> = ["/changes/poll", "/live"]
    private static let burst = 400

    private let log = Logger(subsystem: "org.taylormitchell.ori", category: "trace")
    private let lock = NSLock()
    private let monitor = NWPathMonitor()
    private var timer: DispatchSourceTimer?

    // Guarded by `lock`. `awake` is ms the process has run and `front` ms it has been active, so time iOS had it suspended never counts as waiting.
    private var number = 0
    private var ids = 0
    private var ticked = 0
    private var awakeBefore = 0
    private var active = false
    private var frontBefore = 0
    private var works: [Int: Work] = [:]
    private var pages: [String: Page] = [:]
    private var quiet: [String: Quiet] = [:]
    private var network = ""
    private var mainAsked: Int?
    private var poolAsked: Int?
    private var mainReports = 0
    private var poolReports = 0
    private var minute = 0
    private var minuteCPU = 0.0
    private var burstStart = 0
    private var burstLines = 0
    private var battery = ""

    /// Sets what a page still blank says; nil clears it. Set and called on the main thread.
    var show: ((String, String?) -> Void)?
    /// What the app holds for a page, asked when it stays blank. Set and called on the main thread.
    var holds: ((String) -> String)?

    private let origin = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
    /// Ms since the run began, on a clock that keeps going while the phone sleeps.
    private var now: Int { Int((clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) - origin) / 1_000_000) }
    private var awake: Int { awakeBefore + min(now - ticked, 3_000) }
    private var front: Int { frontBefore + (active ? min(now - ticked, 3_000) : 0) }

    // MARK: Lifecycle

    @MainActor
    func start() {
        _ = Telemetry.shared
        let info = ProcessInfo.processInfo
        let defaults = UserDefaults.standard
        note("app", "launch build \(Telemetry.shared.release), iOS \(info.operatingSystemVersion.majorVersion).\(info.operatingSystemVersion.minorVersion).\(info.operatingSystemVersion.patchVersion), \(Self.model), runs on \(OriBackend.chosen.rawValue), zone \(TimeZone.current.identifier), \(Self.freeDisk)\(info.environment["ActivePrewarm"] == "1" ? ", started early by iOS" : "")")
        if let last = defaults.string(forKey: "traceLast") {
            note("app", "the last run \(last)")
            let build = defaults.string(forKey: "traceBuild") ?? "unknown"
            if build != Telemetry.shared.release { note("app", "updated from build \(build)") }
        }
        defaults.set(Telemetry.shared.release, forKey: "traceBuild")
        last("ended before it came to the front")
        Crashes.shared.start()
        Taps.shared.start()

        let center = NotificationCenter.default
        func on(_ name: Notification.Name, _ run: @escaping @MainActor () -> Void) {
            center.addObserver(forName: name, object: nil, queue: nil) { _ in
                if Thread.isMainThread { MainActor.assumeIsolated(run) } else { DispatchQueue.main.async { MainActor.assumeIsolated(run) } }
            }
        }
        on(UIApplication.didBecomeActiveNotification) { self.activate(true) }
        on(UIApplication.willResignActiveNotification) { self.activate(false) }
        on(UIApplication.willEnterForegroundNotification) { self.note("app", "coming to the foreground") }
        on(UIApplication.didEnterBackgroundNotification) {
            self.note("app", "in the background")
            self.last("ended in the background, as iOS does when it needs the memory or the app is swiped away")
        }
        on(UIApplication.willTerminateNotification) { self.note("app", "terminating"); self.last("was terminated") }
        on(UIApplication.didReceiveMemoryWarningNotification) { self.note("app", "memory warning, \(Self.memory)") }
        on(UIApplication.protectedDataWillBecomeUnavailableNotification) { self.note("app", "phone locked") }
        on(UIApplication.protectedDataDidBecomeAvailableNotification) { self.note("app", "phone unlocked") }
        on(UIApplication.significantTimeChangeNotification) { self.note("app", "the day, clock or zone changed: \(TimeZone.current.identifier)") }
        on(.NSProcessInfoPowerStateDidChange) { self.note("app", "low power mode \(info.isLowPowerModeEnabled ? "on" : "off")") }
        on(ProcessInfo.thermalStateDidChangeNotification) { self.note("app", "heat \(["normal", "fair", "serious", "critical"][min(3, info.thermalState.rawValue)])") }
        UIDevice.current.isBatteryMonitoringEnabled = true

        monitor.pathUpdateHandler = { [self] path in
            let kind = path.status != .satisfied ? "none" : (path.usesInterfaceType(.wifi) ? "wifi" : path.usesInterfaceType(.cellular) ? "cellular" : "other") + (path.isConstrained ? ", low data" : "")
            let changed = lock.withLock { () -> Bool in
                defer { network = kind }
                return network != kind
            }
            guard changed else { return }
            note("app", "network \(kind)")
            if kind != "none" { Telemetry.shared.retry() }
        }
        monitor.start(queue: Telemetry.shared.queue)

        let timer = DispatchSource.makeTimerSource(queue: Telemetry.shared.queue)
        timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(100))
        timer.setEventHandler { [self] in tick() }
        timer.resume()
        self.timer = timer
    }

    /// How this run ended, as far as it knows now, for the next launch to say.
    private func last(_ how: String) { UserDefaults.standard.set("(\(Telemetry.shared.run)) \(how)", forKey: "traceLast") }

    @MainActor
    private func activate(_ now: Bool) {
        lock.withLock {
            guard active != now else { return }
            advance()
            active = now
            add("app", now ? "active, in front" : "inactive")
        }
        if now { last("ended while in front, without going to the background: a crash, a kill, or an install over it") }
    }

    // MARK: Recording

    func note(_ kind: String, _ text: String) {
        lock.withLock { add(kind, text) }
    }

    /// Work that ends later: noted when it does, and while it still runs once that takes long.
    func begin(_ kind: String, _ name: String, step: String? = nil) -> Int {
        lock.withLock {
            ids += 1
            works[ids] = Work(kind: kind, name: name, began: now, beganAwake: awake, step: step, stepAwake: awake)
            return ids
        }
    }

    /// Where the work has got to. The time each step took is given when the work was slow.
    func step(_ id: Int, _ step: String) {
        lock.withLock {
            guard var work = works[id] else { return }
            finishStep(&work)
            work.step = step
            work.stepAwake = awake
            works[id] = work
        }
    }

    func isOpen(_ id: Int) -> Bool { lock.withLock { works[id] != nil } }

    /// `failure` is why it did not work; `routine` work is only counted when it was quick.
    func end(_ id: Int, _ result: String = "", failure: String? = nil, routine: Bool = false) {
        lock.withLock {
            guard var work = works.removeValue(forKey: id) else { return }
            let took = now - work.began
            let ran = awake - work.beganAwake
            if failure == nil, ran < 1_000, routine || Self.routine.contains(work.name) {
                quiet[work.name, default: Quiet()].count += 1
                quiet[work.name]!.longest = max(quiet[work.name]!.longest, ran)
                return
            }
            finishStep(&work)
            var text = "\(work.name) \(failure == nil ? "took" : "FAILED after") \(Self.span(ran))"
            if took - ran > 3_000 { text += " (\(Self.span(took)) with the app suspended)" }
            if !result.isEmpty { text += ", \(result)" }
            if let failure { text += ": \(failure)" }
            if ran >= 250 || failure != nil, !work.steps.isEmpty { text += " [\(work.steps.joined(separator: ", "))]" }
            add(failure == nil ? work.kind : "error", text)
        }
    }

    private func finishStep(_ work: inout Work) {
        if let step = work.step { work.steps.append("\(step) \(Self.span(awake - work.stepAwake))") }
        if work.steps.count > 12 { work.steps.removeFirst() }
    }

    /// A page came on screen, or what it draws changed.
    func page(_ path: String, _ seen: PageSeen) {
        let cleared: Bool = lock.withLock {
            guard var page = pages[path] else {
                pages[path] = Page(seen: seen, since: front)
                add("page", "\(Self.name(path)) opened, \(seen.text)")
                return false
            }
            guard page.seen != seen else { return false }
            let wait = page.seen.blank ? " after \(Self.span(front - page.since)) blank" : ""
            add("page", "\(Self.name(path)) \(seen.text)\(wait)")
            let told = page.reports >= 2
            if seen.blank != page.seen.blank { page.since = front; page.reports = 0 }
            page.seen = seen
            pages[path] = page
            return told && !seen.blank
        }
        if cleared { DispatchQueue.main.async { self.show?(path, nil) } }
    }

    func left(_ path: String) {
        lock.withLock {
            let page = pages.removeValue(forKey: path)
            add("page", "\(Self.name(path)) left\(page.map { $0.seen.blank ? ", still blank after \(Self.span(front - $0.since))" : "" } ?? "")")
        }
    }

    /// A message the app showed. What it quotes, and the item a failure names, may be a note's own text, so only the wording around them and the reason are kept.
    func said(_ message: String) {
        var text = message.replacingOccurrences(of: "“[^”]*”", with: "“…”", options: .regularExpression)
        if let colon = text.range(of: ": ") {
            text = text[..<colon.lowerBound].split(separator: " ").prefix(3).joined(separator: " ") + "… : " + text[colon.upperBound...]
        }
        text = text.replacingOccurrences(of: "^((Undid|Redid) \\w+|Deleted|Removed|Moved|Renamed|Created|Added|Completed|Reopened) .*", with: "$1 …", options: .regularExpression)
        note("say", text)
    }

    // MARK: Lines

    /// Called under `lock`. Every line is numbered, dropped ones too, so a hole in what arrives shows.
    private func add(_ kind: String, _ text: String) {
        number += 1
        let at = now
        if at - burstStart > 10_000 {
            if burstLines > Self.burst { Telemetry.shared.step([number, at, "error", "\(burstLines - Self.burst) lines dropped, too many at once"], urgent: false); number += 1 }
            burstStart = at
            burstLines = 0
        }
        burstLines += 1
        guard burstLines <= Self.burst else { return }
        let line = String(text.replacing("\n", with: " ").prefix(400))
        log.debug("\(kind, privacy: .public) \(line, privacy: .public)")
        Telemetry.shared.step([number, at, kind, line], urgent: ["error", "stall", "stuck"].contains(kind))
    }

    /// Moves the awake and front clocks up to now. Called under `lock`.
    private func advance() {
        let gap = min(now - ticked, 3_000)
        awakeBefore += gap
        if active { frontBefore += gap }
        ticked = now
    }

    private func tick() {
        var messages: [(String, String)] = []
        var blank: [String] = []
        let isActive: Bool = lock.withLock {
            let gap = now - ticked
            if gap > 5_000 { add("app", "did not run for \(Self.span(gap))\(active ? ", while in front" : ", suspended")") }
            advance()
            var slow: [String: (count: Int, longest: Int)] = [:]
            for (id, var work) in works where work.reports < Self.marks.count && awake - work.beganAwake >= Self.marks[work.reports] {
                work.reports += 1
                works[id] = work
                let known = slow[work.described] ?? (0, 0)
                slow[work.described] = (known.count + 1, max(known.longest, awake - work.beganAwake))
            }
            for (name, found) in slow.sorted(by: { $0.key < $1.key }) { add("stuck", "\(found.count > 1 ? "\(found.count) x " : "")\(name), still running after \(Self.span(found.longest))") }
            guard active else { return false }
            for (path, var page) in pages where page.seen.blank {
                let age = front - page.since
                if page.reports < Self.marks.count, age >= Self.marks[page.reports] {
                    page.reports += 1
                    pages[path] = page
                    add("stuck", "page \(Self.name(path)) still blank after \(Self.span(age)), \(waiting(path))")
                    blank.append(path)
                }
                if age >= Self.marks[1] { messages.append((path, "Still loading after \(age / 1000) s, \(waiting(path)).")) }
            }
            if awake - minute >= 60_000 { eachMinute() }
            return true
        }
        if isActive { probe() }
        if !blank.isEmpty { DispatchQueue.main.async { for path in blank where self.isBlank(path) { if let held = self.holds?(path) { self.note("page", "\(Self.name(path)) is blank while \(held)") } } } }
        if !messages.isEmpty { DispatchQueue.main.async { for (path, text) in messages { self.show?(path, text) } } }
        Telemetry.shared.tick()
    }

    private func isBlank(_ path: String) -> Bool { lock.withLock { pages[path]?.seen.blank == true } }

    /// What a blank page waits on. Called under `lock`.
    private func waiting(_ path: String) -> String {
        let reads = open("read")
        guard reads.isEmpty else { return "waiting on \(reads)" }
        return "nothing is being read" + (works.isEmpty ? "" : ", while running \(open(nil))")
    }

    /// The work still running, like items together. Called under `lock`.
    private func open(_ kind: String?) -> String {
        Dictionary(grouping: works.values.filter { kind == nil || $0.kind == kind }, by: \.described).sorted { $0.key < $1.key }.prefix(8).map { name, group in
            "\(group.count > 1 ? "\(group.count) x " : "")\(name) for \(Self.span(awake - (group.map(\.beganAwake).min() ?? awake)))"
        }.joined(separator: "; ")
    }

    /// Whether the main thread and Swift's cooperative pool still run what they are handed.
    private func probe() {
        let (askMain, askPool) = lock.withLock { () -> (Bool, Bool) in
            if let mainAsked, mainReports < Self.marks.count, awake - mainAsked >= Self.marks[mainReports] {
                mainReports += 1
                add("stall", "main thread has not answered for \(Self.span(awake - mainAsked)): the screen is frozen")
            }
            if let poolAsked, poolReports < Self.marks.count, awake - poolAsked >= Self.marks[poolReports] {
                poolReports += 1
                add("stall", "no background thread has been free for \(Self.span(awake - poolAsked)); running: \(open(nil))")
            }
            let ask = (mainAsked == nil, poolAsked == nil)
            if ask.0 { mainAsked = awake }
            if ask.1 { poolAsked = awake }
            return ask
        }
        if askMain {
            DispatchQueue.main.async { [self] in
                let level = MainActor.assumeIsolated { UIDevice.current.batteryLevel }
                lock.withLock {
                    if let mainAsked, awake - mainAsked >= 500 { add("stall", "main thread answered after \(Self.span(awake - mainAsked))") }
                    (mainAsked, mainReports) = (nil, 0)
                    battery = level < 0 ? "" : ", battery \(Int(level * 100))%"
                }
            }
        }
        if askPool {
            Task.detached(priority: .userInitiated) { [self] in
                lock.withLock {
                    if let poolAsked, awake - poolAsked >= 500 { add("stall", "a background thread was free after \(Self.span(awake - poolAsked))") }
                    (poolAsked, poolReports) = (nil, 0)
                }
            }
        }
    }

    /// What the app used in a minute in front, and the routine work it was not worth a line each for. Called under `lock`.
    private func eachMinute() {
        let cpu = Self.cpu
        let counts = quiet.sorted { $0.key < $1.key }.map { "\($0.value.count) \($0.key) (longest \(Self.span($0.value.longest)))" }
        add("use", "\(Self.memory), \(String(format: "%.1f", cpu - minuteCPU)) s of processor in \(Self.span(awake - minute))\(battery), \(Telemetry.shared.sentBytes / 1000) kB of telemetry sent this run\(counts.isEmpty ? "" : "; \(counts.joined(separator: ", "))")")
        quiet = [:]
        minute = awake
        minuteCPU = cpu
    }

    // MARK: Words

    /// A path as a line gives it: the workspace root has none of its own.
    static func name(_ path: String) -> String { path.isEmpty ? "/" : path }

    /// What a request is about: the paths its body names, and nothing else from it.
    static func subject(_ operation: String, _ body: Data) -> String {
        guard !routine.contains(operation), body.count < 64_000, let fields = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else { return operation }
        if let path = fields["path"] as? String ?? fields["parentPath"] as? String { return "\(operation) \(name(path))" }
        if let paths = fields["paths"] as? [String], let first = paths.first { return "\(operation) \(name(first))\(paths.count > 1 ? " and \(paths.count - 1) more" : "")" }
        return operation
    }

    static func span(_ ms: Int) -> String {
        switch ms {
        case ..<1_000: "\(ms) ms"
        case ..<120_000: String(format: "%.1f s", Double(ms) / 1000)
        case ..<7_200_000: "\(ms / 60_000) min"
        default: String(format: "%.1f h", Double(ms) / 3_600_000)
        }
    }

    static func size(_ bytes: Int) -> String { bytes < 1_000 ? "\(bytes) B" : bytes < 1_000_000 ? "\(bytes / 1_000) kB" : String(format: "%.1f MB", Double(bytes) / 1e6) }

    private static var memory: String {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) } }
        return result == KERN_SUCCESS ? "\(info.phys_footprint / 1_000_000) MB of memory" : "memory unknown"
    }

    private static var cpu: Double {
        var usage = rusage()
        getrusage(RUSAGE_SELF, &usage)
        return Double(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) + Double(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1e6
    }

    private static var freeDisk: String {
        let free = (try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityKey]))?.volumeAvailableCapacity
        return free.map { "\($0 / 1_000_000_000) GB free" } ?? "free space unknown"
    }

    private static var model: String {
        var system = utsname()
        uname(&system)
        return withUnsafeBytes(of: &system.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }
}

/// What a page has on screen: nothing yet, or what it draws, in a few words that carry no content.
struct PageSeen: Equatable {
    let blank: Bool
    let text: String

    static let blank = PageSeen(blank: true, text: "blank")
    static func error(_ message: String) -> PageSeen { PageSeen(blank: false, text: "shows an error: \(message)") }

    /// The rows' count and a short code of which rows in which order, the same wherever the same rows are shown, so two devices' pages can be compared.
    static func rows(_ keys: [String]) -> PageSeen {
        var hash: UInt32 = 2_166_136_261
        for key in keys {
            for byte in key.utf8 { hash = (hash ^ UInt32(byte)) &* 16_777_619 }
            hash = (hash ^ 10) &* 16_777_619
        }
        return PageSeen(blank: false, text: "shows \(keys.count) rows #\(String(hash, radix: 16))")
    }
}
