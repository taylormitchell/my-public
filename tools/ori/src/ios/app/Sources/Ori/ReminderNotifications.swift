import SwiftUI
import UserNotifications

/// Todo reminders as notifications on this iPhone (SCH-07, SCH-12). At launch, in front, after each index catch-up, after Ori writes here and in a background refresh, it reads the open todos with a reminder from the Rust engine and schedules the nearest ones as local notifications, replacing what is pending so the set always matches the replica. iOS keeps at most 64 pending, so later ones wait for a later pass.
///
/// What it schedules it also writes to `.ori/reminder-claims/<device>.json`, which Tide syncs to my-server; the reminder runner skips a claimed reminder instead of sending it through Pushover while the claim holds: the file was refreshed in the last 6 hours and the reminder was pending at a refresh before its time (docs/REMINDERS.md). A claim stays a week after its time, so the runner sees it after the phone delivered it. Without notification permission the claims are empty, even of reminders that came due, and Pushover delivers everything.
/// PA-55: iOS delivers reminders as notifications on the phone, scheduled from its replica, with Complete and Remind in 1 Hour; the web leaves delivery to the server's push (SCH-07). Reason: only a native app can schedule notifications on its device that fire while it is closed.
@MainActor
final class ReminderNotifications: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = ReminderNotifications()

    /// The todo a tapped notification opens; `OriRoot` pushes it and clears this.
    @Published var opening: String?

    private static let prefix = "reminder|"
    private static let limit = 60
    private static let claimDays = 7.0
    private static let claimsKey = "oriReminderClaims"
    private let center = UNUserNotificationCenter.current()
    private var api: OriAPI?
    private var sync: ((Bool) async -> Void)?
    private var soon: Task<Void, Never>?

    private struct Reminder: Codable, Hashable {
        let id: String
        let at: String
        let path: String
        var title: String?
        /// The last refresh at which this reminder was still pending, for claims.
        var claimedAt: String?
        var identifier: String { "\(ReminderNotifications.prefix)\(id)|\(at)" }
        var date: Date? { CalendarDate.instant(at) }
    }

    private struct Claims: Codable {
        let device: String
        let refreshedAt: String
        let reminders: [Reminder]
    }

    /// Set by the app: the Rust engine's API, and a Tide sync that publishes what this wrote (`true` scans the whole replica first).
    func start(api: OriAPI, sync: @escaping (Bool) async -> Void) {
        self.api = api
        self.sync = sync
        let complete = UNNotificationAction(identifier: "complete", title: "Complete")
        let snooze = UNNotificationAction(identifier: "snooze", title: "Remind in 1 Hour")
        center.setNotificationCategories([UNNotificationCategory(identifier: "reminder", actions: [complete, snooze], intentIdentifiers: [])])
        NotificationCenter.default.addObserver(forName: .oriIndexCaughtUp, object: nil, queue: .main) { _ in
            Task { @MainActor in ReminderNotifications.shared.reschedule() }
        }
        reschedule()
    }

    /// A pass half a second on, once a burst of triggers has stopped.
    func reschedule() {
        soon?.cancel()
        soon = Task {
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { await refresh() }
        }
    }

    /// Asks for permission the first time it matters: when a reminder is set here or a todo with an upcoming one is opened. `-oriNotifications NO` never asks; the UI tests launch so, since the system alert would block them.
    func askPermission() {
        guard UserDefaults.standard.string(forKey: "oriNotifications") != "NO" else { return }
        Task {
            guard await center.notificationSettings().authorizationStatus == .notDetermined else { return }
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            reschedule()
        }
    }

    func refresh() async {
        guard let api else { return }
        let work = ReadTrace.shared.began("reminders")
        defer { ReadTrace.shared.ended(work) }
        var index = 0
        while LocalIndexState.shared.building != nil, index < 20 {
            try? await Task.sleep(for: .milliseconds(500))
            index += 1
        }
        let status = await center.notificationSettings().authorizationStatus
        var upcoming: [Reminder] = []
        let allowed = [.authorized, .provisional, .ephemeral].contains(status)
        if allowed {
            // The index answers 503 while it is first built; its catch-up runs this again.
            guard let items = try? await api.evaluate("type:todo reminder:true") else { return }
            upcoming = Self.upcoming(items)
        }
        let pending = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(Self.prefix) }
        let wanted = Dictionary(upcoming.map { ($0.identifier, $0) }, uniquingKeysWith: { first, _ in first })
        let kept = Set(pending.filter { wanted[$0.identifier]?.title == $0.content.title }.map(\.identifier))
        center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter { !kept.contains($0) })
        for reminder in upcoming where !kept.contains(reminder.identifier) {
            guard let date = reminder.date else { continue }
            let content = UNMutableNotificationContent()
            content.title = reminder.title ?? reminder.path
            content.body = Self.folder(reminder.path)
            content.sound = .default
            content.categoryIdentifier = "reminder"
            content.userInfo = ["path": reminder.path]
            let trigger = UNCalendarNotificationTrigger(dateMatching: Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date), repeats: false)
            try? await center.add(UNNotificationRequest(identifier: reminder.identifier, content: content, trigger: trigger))
        }
        await claim(upcoming, allowed: allowed)
    }

    /// Open todos whose reminder is ahead, nearest first, as many as iOS keeps.
    private static func upcoming(_ items: [OriItem]) -> [Reminder] {
        let now = Date().addingTimeInterval(5)
        return items.compactMap { item -> Reminder? in
            let fm = item.frontmatter
            guard let id = fm["id"]?.string?.trimmingCharacters(in: .whitespaces), !id.isEmpty,
                  let at = fm["reminder"]?["at"]?.string?.trimmingCharacters(in: .whitespaces),
                  let date = CalendarDate.instant(at), date > now,
                  fm["completedAt"]?.string == nil,
                  !["done", "closed", "completed"].contains(fm["status"]?.string?.lowercased() ?? "")
            else { return nil }
            return Reminder(id: id, at: at, path: item.path, title: item.title ?? fm["title"]?.string)
        }
        .sorted { ($0.date ?? .distantFuture) < ($1.date ?? .distantFuture) }
        .prefix(limit)
        .map { $0 }
    }

    /// What is scheduled, plus what was and has come due in the last week, so the runner sees the claim after the phone delivered it, with when each was last pending. Written when the reminders changed or the last write is half an hour old, since the runner stops honouring a file not refreshed for 6 hours. The simulator claims nothing unless `-oriReminderClaims 1`, since a claim stops Pushover and only the phone notifies Taylor.
    private func claim(_ scheduled: [Reminder], allowed: Bool) async {
        #if targetEnvironment(simulator)
        guard TestMode.enabled || UserDefaults.standard.bool(forKey: "oriReminderClaims") else { return }
        #endif
        let now = Date()
        let stamp = CalendarDate.iso(now)
        let earlier = !allowed ? [] : ((try? JSONDecoder().decode([Reminder].self, from: UserDefaults.standard.data(forKey: Self.claimsKey) ?? Data())) ?? [])
            .filter { guard let date = $0.date else { return false }; return date <= now && now.timeIntervalSince(date) < Self.claimDays * 86_400 }
        let reminders = (earlier + scheduled.map { Reminder(id: $0.id, at: $0.at, path: $0.path, claimedAt: stamp) })
            .sorted { ($0.date ?? .distantPast, $0.id) < ($1.date ?? .distantPast, $1.id) }
        let relative = ".ori/reminder-claims/\(Workspace.device).json"
        let url = Workspace.replicaRoot.appending(path: relative)
        let existing = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Claims.self, from: $0) }
        let same = existing.map { $0.reminders.map(\.identifier) == reminders.map(\.identifier) } ?? reminders.isEmpty
        let recent = existing.flatMap { CalendarDate.instant($0.refreshedAt) }.map { now.timeIntervalSince($0) < 1_800 } ?? false
        guard !same || (!recent && !reminders.isEmpty) else { return }
        UserDefaults.standard.set(try? JSONEncoder().encode(reminders), forKey: Self.claimsKey)
        let claims = Claims(device: Workspace.device, refreshedAt: stamp, reminders: reminders)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(claims) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard (try? data.write(to: url, options: .atomic)) != nil else { return }
        let scanned = await Task.detached { Workspace.scan([relative]) }.value
        await sync?(!scanned)
    }

    private static func folder(_ path: String) -> String {
        let parent = path.split(separator: "/").dropLast().joined(separator: "/")
        return parent.isEmpty ? "Ori" : parent
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let path = response.notification.request.content.userInfo["path"] as? String else { return }
        await respond(response.actionIdentifier, path: path)
    }

    /// A tap opens the todo; Complete and Remind in 1 Hour run the commands Complete and Reminder… (SCH-05) through the engine, then sync so the change leaves the phone even when iOS suspends it soon after.
    private func respond(_ action: String, path: String) async {
        switch action {
        case "complete":
            try? await api?.complete(path, completed: true)
        case "snooze":
            try? await api?.updateTodos([path], ["reminder": .object(["at": .string(CalendarDate.iso(Date().addingTimeInterval(3600)))])])
        default:
            opening = path
            return
        }
        await refresh()
        await sync?(true)
    }
}
