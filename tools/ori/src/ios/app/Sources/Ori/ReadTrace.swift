import Foundation
import os
import UIKit

/// DIAGNOSTIC (tools/ori/todos/the-today-page-doesnt-load-on-ios): added to show which step of a page's reads stops on Taylor's phone. What of it stays afterwards is decided in tools/ori/todos/make-oris-always-on-telemetry-good-enough-to-debug-the-next-unknown-problem.
///
/// It keeps a line for each step of each read, each page's life and the work that first runs as the app comes to the front, and sends the new lines to telemetry (`read trace`) when a page has stayed blank for 10, 30 and 60 s in front, when it then draws, on Retry and each time the app leaves the front. Its timer, queue and request use GCD and `URLSession`'s callbacks and none of Swift's cooperative threads, so what holds the reads cannot hold the report. What is not sent waits on disk for the next launch. A line starts `ms since launch/ms in front`. Paths and timings only.
final class ReadTrace: @unchecked Sendable {
    static let shared = ReadTrace()
    /// The page read the current task is making, so the engine can record its steps against it.
    @TaskLocal static var current: Int?

    private struct Read { let page: String; let path: String; let what: String; let asked: Int; let askedInFront: Int; var step = "asked"; var since: Int; var reports = 0 }
    private struct Call { let operation: String; let read: Int?; let queued: Int; var started: Int? }
    private struct Blank { let since: Int; var reports = 0; var retried: Int? }

    /// Milliseconds in front at which a blank page, or a read still out, is reported.
    private static let marks = [10_000, 30_000, 60_000]
    private static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    private static let outboxFile = folder.appendingPathComponent("read-trace-outbox.json")
    private static let unfinishedFile = folder.appendingPathComponent("read-trace-unfinished.json")

    private let log = Logger(subsystem: "org.taylormitchell.ori", category: "read-trace")
    private let lock = NSLock()
    private let queue = DispatchQueue(label: "org.taylormitchell.ori.read-trace", qos: .userInitiated)
    private let began = DispatchTime.now()
    private var timer: DispatchSourceTimer?

    // Guarded by `lock`.
    private var activeSince: Int?
    private var activeBefore = 0
    private var lines: [String] = []
    private var ids = 0
    private var retries = 0
    private var reads: [Int: Read] = [:]
    private var calls: [Int: Call] = [:]
    private var blank: [String: Blank] = [:]
    private var ready: [String: Bool] = [:]
    private var askedFor: Set<String> = []
    private var working: [Int: (name: String, began: Int, detail: String)] = [:]
    private var poolAsked: Int?
    private var mainAsked: Int?

    // Used on `queue` only.
    private var outbox: [[String: Any]] = []
    private var sending = false
    private var sentAt = 0
    private var savedAt = 0
    private var whenSent: [() -> Void] = []

    /// Sets what a page still blank says; nil clears it. Set and called on the main thread.
    var show: ((String, String?) -> Void)?

    private var now: Int { Int((DispatchTime.now().uptimeNanoseconds - began.uptimeNanoseconds) / 1_000_000) }
    /// Milliseconds the app has been active, so a suspension never counts as waiting. Read under `lock`.
    private var front: Int { activeBefore + (activeSince.map { now - $0 } ?? 0) }

    func start() {
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { [self] _ in activate(true) }
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: nil) { [self] _ in activate(false) }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: nil) { [self] _ in note("entering foreground") }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [self] _ in MainActor.assumeIsolated { leave() } }
        queue.async { [self] in load() }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [self] in tick() }
        timer.resume()
        self.timer = timer
    }

    func note(_ text: String) {
        lock.withLock { add(text) }
    }

    // MARK: Reads

    func asked(page: String, route: String, path: String, tag: String?) -> Int {
        lock.withLock {
            ids += 1
            let what = path.isEmpty ? route : "\(route) \(path)"
            reads[ids] = Read(page: page, path: path, what: what, asked: now, askedInFront: front, since: now)
            askedFor.formUnion([page, path])
            add("r\(ids) asked \(what) for page \(page)\(tag.map { " [\($0)]" } ?? "")")
            return ids
        }
    }

    func step(_ read: Int, _ step: String) {
        lock.withLock { record(read, step) }
    }

    func received(_ read: Int) {
        lock.withLock {
            add("r\(read) main actor received")
            reads[read] = nil
        }
    }

    func loopEnded(_ page: String, ready isReady: Bool?, inFlight: Int, listed: Bool) {
        lock.withLock {
            ready[page] = isReady
            add("loop for \(page) ended, core ready \(isReady.map(String.init) ?? "unknown"), \(inFlight) reads in flight, listing \(listed ? "set" : "unset")")
        }
    }

    func queued(_ operation: String) -> Int {
        lock.withLock {
            ids += 1
            calls[ids] = Call(operation: operation, read: Self.current, queued: now)
            if let read = Self.current { record(read, "engine task queued") }
            return ids
        }
    }

    func started(_ call: Int) {
        lock.withLock {
            calls[call]?.started = now
            if let read = calls[call]?.read { record(read, "engine task running") }
        }
    }

    func returned(_ call: Int) {
        lock.withLock {
            guard let done = calls.removeValue(forKey: call) else { return }
            if let read = done.read {
                record(read, "engine returned")
            } else if now - done.queued > 1_000 {
                add("engine \(done.operation) took \(now - done.queued) ms, \((done.started ?? now) - done.queued) of them waiting for a thread")
            }
        }
    }

    // MARK: Other work

    func began(_ name: String) -> Int {
        lock.withLock {
            ids += 1
            working[ids] = (name, now, "")
            add("\(name) began")
            return ids
        }
    }

    /// How far a piece of work has got, for a report sent while it still runs.
    func progress(_ work: Int, _ detail: String) {
        lock.withLock { working[work]?.detail = detail }
    }

    func ended(_ work: Int, _ detail: String = "") {
        lock.withLock {
            guard let done = working.removeValue(forKey: work) else { return }
            add("\(done.name) ended after \(now - done.began) ms\(detail.isEmpty ? "" : ", \(detail)")")
        }
    }

    // MARK: Pages

    /// A page appeared, or what it has to draw changed.
    func page(_ path: String, blank isBlank: Bool) {
        let stuck: Bool = lock.withLock {
            if isBlank {
                if blank[path] == nil {
                    blank[path] = Blank(since: front)
                    add("page \(path) blank")
                }
                return false
            }
            guard let was = blank.removeValue(forKey: path) else {
                add("page \(path) drawn")
                return false
            }
            add("page \(path) drawn after \(front - was.since) ms in front")
            return was.reports > 0
        }
        guard stuck else { return }
        report("drawn after being blank", path)
        DispatchQueue.main.async { self.show?(path, nil) }
    }

    /// Leaving does not end the watch: the reads stay out, and a page left and reopened is still the same wait.
    func left(_ path: String) {
        lock.withLock { add("page \(path) left\(blank[path].map { ", still blank after \(front - $0.since) ms in front" } ?? "")") }
    }

    func retry(_ path: String) -> String {
        let tag: String = lock.withLock {
            retries += 1
            add("retry\(retries) tapped on \(path)")
            blank[path]?.retried = front
            return "retry\(retries)"
        }
        report("Retry tapped", path)
        return tag
    }

    // MARK: Reporting

    private func add(_ text: String) {
        lines.append("\(now)/\(front) \(text)")
        log.debug("\(self.now)/\(self.front) \(text, privacy: .public)")
        if lines.count > 1500 { lines.removeFirst(lines.count - 1500) }
    }

    private func record(_ read: Int, _ step: String) {
        add("r\(read) \(step)")
        reads[read]?.step = step
        reads[read]?.since = now
    }

    private func activate(_ active: Bool) {
        lock.withLock {
            if active, activeSince == nil {
                activeSince = now
                add("active")
            } else if !active, let since = activeSince {
                activeBefore += now - since
                activeSince = nil
                add("inactive")
            }
        }
    }

    @MainActor private func leave() {
        note("entered background")
        var task = UIBackgroundTaskIdentifier.invalid
        let end = {
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "read-trace", expirationHandler: end)
        report("background", nil) { DispatchQueue.main.async(execute: end) }
    }

    /// Whether the cooperative pool and the main thread still run what they are handed. Called under `lock`.
    private func probe() {
        if poolAsked == nil {
            poolAsked = now
            Task.detached(priority: .userInitiated) { [self] in
                lock.withLock {
                    if let asked = poolAsked, now - asked > 2_000 { add("thread pool probe answered after \(now - asked) ms") }
                    poolAsked = nil
                }
            }
        }
        if mainAsked == nil {
            mainAsked = now
            DispatchQueue.main.async { [self] in
                lock.withLock {
                    if let asked = mainAsked, now - asked > 2_000 { add("main thread probe answered after \(now - asked) ms") }
                    mainAsked = nil
                }
            }
        }
    }

    private func tick() {
        var due: [(why: String, path: String)] = []
        var messages: [(String, String)] = []
        let unfinished: Bool = lock.withLock {
            if !blank.isEmpty || !reads.isEmpty { probe() }
            guard activeSince != nil else { return !blank.isEmpty }
            for (path, var page) in blank {
                let age = front - page.since
                if page.reports < Self.marks.count, age >= Self.marks[page.reports] {
                    due.append(("blank for \(Self.marks[page.reports] / 1000) s", path))
                    page.reports += 1
                }
                if let retried = page.retried, front - retried >= 10_000 {
                    due.append(("10 s after Retry", path))
                    page.retried = nil
                }
                blank[path] = page
                if age >= Self.marks[0] { messages.append((path, message(path, age))) }
            }
            // A read still out is reported whether or not any view says its page is blank.
            for (id, var read) in reads where read.reports < Self.marks.count && front - read.askedInFront >= Self.marks[read.reports] {
                if !due.contains(where: { $0.path == read.page }) { due.append(("a read out for \(Self.marks[read.reports] / 1000) s", read.page)) }
                read.reports += 1
                reads[id] = read
            }
            return !blank.isEmpty || reads.values.contains { now - $0.asked > 5_000 }
        }
        for (why, path) in due { report(why, path) }
        if !messages.isEmpty { DispatchQueue.main.async { for (path, text) in messages { self.show?(path, text) } } }
        guard !TestMode.enabled else { return }
        // A process that ends while stuck, without reaching the background, leaves this for the next launch.
        if !unfinished {
            if savedAt > 0 { try? FileManager.default.removeItem(at: Self.unfinishedFile) }
            savedAt = 0
        } else if now - savedAt >= 3_000 {
            savedAt = now
            write([lock.withLock { event("last record of a launch that ended unfinished", nil) }], to: Self.unfinishedFile)
        }
        if !outbox.isEmpty, now - sentAt >= 10_000 { send() }
    }

    /// What the blank page says. Reads of the view state or of the page's own path count, whichever page asked for them. Called under `lock`.
    private func message(_ path: String, _ age: Int) -> String {
        let head = "Diagnostic build. \(path) is still blank after \(age / 1000) s in front."
        let waiting = reads.values.filter { $0.page == path || $0.path == path || $0.path.isEmpty }
        guard !waiting.isEmpty else {
            guard askedFor.contains(path) else { return "\(head) It has not asked for a read yet." }
            return "\(head) Every read it asked for has finished (core ready: \(ready[path].map(String.init) ?? "unknown")), but there are no rows."
        }
        let named = Dictionary(grouping: waiting) { "\($0.what), \($0.step)" }.map { name, group in
            "\(group.count) x \(name), \((now - (group.map(\.asked).min() ?? now)) / 1000) s"
        }.sorted()
        return "\(head) Waiting on \(named.joined(separator: "; ")). Engine calls open: \(calls.count)."
    }

    /// The open reads, one line for each kind of read at each step, so hundreds of them stay short. Called under `lock`.
    private func openReads() -> [String] {
        Dictionary(grouping: reads.values) { "\($0.what) for page \($0.page): \($0.step)" }.map { name, group in
            let asked = group.map(\.asked)
            return "\(group.count) x \(name), asked \(now - (asked.max() ?? now)) to \(now - (asked.min() ?? now)) ms ago"
        }.sorted()
    }

    /// Called under `lock`.
    private func event(_ why: String, _ page: String?) -> [String: Any] {
        Telemetry.shared.event("read trace", level: "warn", context: [
            "why": why,
            "page": page.map { $0 as Any } ?? NSNull(),
            "msInFront": front,
            "blankPages": blank.map { "\($0.key): \(front - $0.value.since) ms in front, core ready \(ready[$0.key].map(String.init) ?? "unknown")" },
            "openReadCount": reads.count,
            "openReads": Array(openReads().prefix(40)),
            "openEngineCallCount": calls.count,
            "openEngineCalls": Array(Dictionary(grouping: calls.values) { "\($0.operation) \($0.started == nil ? "waiting for a thread" : "running")" }.map { name, group in
                "\(group.count) x \(name), oldest \(now - (group.map(\.queued).min() ?? now)) ms"
            }.sorted().prefix(40)),
            "openWork": working.sorted { $0.key < $1.key }.map { _, work in "\(work.name) running \(now - work.began) ms\(work.detail.isEmpty ? "" : ", \(work.detail)")" },
            "threadPool": poolAsked.map { "probe unanswered for \(now - $0) ms" } ?? "answering",
            "mainThread": mainAsked.map { "probe unanswered for \(now - $0) ms" } ?? "answering",
            "lines": lines,
        ])
    }

    private func report(_ why: String, _ page: String?, then done: (() -> Void)? = nil) {
        queue.async { [self] in
            guard !TestMode.enabled else {
                done?()
                return
            }
            outbox.append(lock.withLock {
                let made = event(why, page)
                lines = []
                return made
            })
            if outbox.count > 100 { outbox.removeFirst() }
            write(outbox, to: Self.outboxFile)
            if let done { whenSent.append(done) }
            send()
        }
    }

    private func load() {
        guard !TestMode.enabled else { return }
        outbox = read(Self.outboxFile) + read(Self.unfinishedFile)
        write(outbox, to: Self.outboxFile)
        try? FileManager.default.removeItem(at: Self.unfinishedFile)
        send()
    }

    private func send() {
        guard !sending else { return }
        guard !outbox.isEmpty else { return finish() }
        sending = true
        sentAt = now
        let batch = outbox
        var request = Telemetry.shared.request(batch)
        request.timeoutInterval = 10
        URLSession.shared.dataTask(with: request) { [self] _, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            queue.async { [self] in
                sending = false
                guard status != 0, status < 500 else { return finish() }
                let sent = Set(batch.compactMap { $0["id"] as? String })
                outbox.removeAll { sent.contains($0["id"] as? String ?? "") }
                write(outbox, to: Self.outboxFile)
                send()
            }
        }.resume()
    }

    private func finish() {
        whenSent.forEach { $0() }
        whenSent = []
    }

    private func read(_ file: URL) -> [[String: Any]] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    }

    private func write(_ events: [[String: Any]], to file: URL) {
        guard !events.isEmpty else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        try? JSONSerialization.data(withJSONObject: events).write(to: file, options: .atomic)
    }
}
