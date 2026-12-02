import SwiftUI

/// Calendar dates as the service stores them (`yyyy-MM-dd`, local) and as the schedule shows them.
enum CalendarDate {
    private static var calendar: Calendar { Calendar.current }

    private static func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = format
        return f
    }

    static func date(_ text: String) -> Date? { formatter("yyyy-MM-dd").date(from: text) }
    static func string(_ date: Date) -> String { formatter("yyyy-MM-dd").string(from: date) }
    static var today: String { OriAPI.today }

    static func adding(days: Int, to text: String) -> String {
        string(calendar.date(byAdding: .day, value: days, to: date(text) ?? Date()) ?? Date())
    }

    static func days(from: String, to: String) -> Int {
        guard let a = date(from), let b = date(to) else { return 0 }
        return calendar.dateComponents([.day], from: a, to: b).day ?? 0
    }

    /// SCH-03: Today, Tomorrow, Yesterday, a weekday within the week, otherwise the month and day (with the year when it is not this one).
    static func label(_ text: String) -> String {
        guard let date = date(text) else { return text }
        let days = days(from: today, to: text)
        switch days {
        case 0: return "Today"
        case 1: return "Tomorrow"
        case -1: return "Yesterday"
        case 2..<7: return formatter("EEE").string(from: date)
        default: return formatter(text.prefix(4) == today.prefix(4) ? "MMM d" : "MMM d, yyyy").string(from: date)
        }
    }

    /// "Mon, Dec 1" for a long form.
    static func longLabel(_ text: String) -> String {
        guard let date = date(text) else { return text }
        return formatter(text.prefix(4) == today.prefix(4) ? "EEE, MMM d" : "EEE, MMM d, yyyy").string(from: date)
    }

    /// The reminder's instant as "Dec 1, 9:00 AM".
    static func reminderLabel(_ at: String) -> String {
        guard let date = Self.instant(at) else { return at }
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: Date())
        return sameYear ? date.formatted(.dateTime.month(.abbreviated).day().hour().minute()) : date.formatted(.dateTime.month(.abbreviated).day().year().hour().minute())
    }

    static func instant(_ at: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: at) ?? ISO8601DateFormatter().date(from: at)
    }

    static func iso(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: date)
    }
}

struct Schedule: Hashable {
    var from: String?
    var by: String?
    var repeats: String?
    var note: String?

    init(from: String? = nil, by: String? = nil, repeats: String? = nil, note: String? = nil) {
        self.from = from
        self.by = by
        self.repeats = repeats
        self.note = note
    }

    init?(_ frontmatter: [String: JSONValue]) {
        guard let value = frontmatter["schedule"], case .object = value else { return nil }
        self.init(from: value["from"]?.string, by: value["by"]?.string, repeats: value["repeat"]?.string, note: value["description"]?.string)
    }

    /// SCH-03: the label a todo's schedule has: one date when it starts and is due the same day, `by` a due date, or a span.
    var label: String? {
        let today = CalendarDate.today
        var from = from
        if let f = from, let b = by, f > b { from = b }
        let future = from.map { $0 > today } ?? false
        if let from, let by, from == by { return CalendarDate.label(by) }
        if let from, let by, future { return "\(CalendarDate.label(from)) to \(CalendarDate.label(by))" }
        if let by { return "by \(CalendarDate.label(by))" }
        if let from, future { return "from \(CalendarDate.label(from))" }
        return nil
    }

    /// The label under the header's chips and the Details row: "by" reads as "Do by".
    var chipLabel: String? { label.map { $0.hasPrefix("by ") ? "Do by " + $0.dropFirst(3) : $0 } }

    var summary: String? {
        [chipLabel, repeats.map { "Repeats \($0)" }].compactMap { $0 }.joined(separator: " · ").trimmed
    }

    var patch: PatchValue {
        var o: [String: PatchValue] = [:]
        if let from { o["from"] = .string(from) }
        if let by { o["by"] = .string(by) }
        if let repeats { o["repeat"] = .string(repeats) }
        if let note { o["description"] = .string(note) }
        return o.isEmpty ? .null : .object(o)
    }
}

extension QuickSchedule {
    var title: String {
        switch self {
        case .today: "Today"
        case .tomorrow: "Tomorrow"
        case .thisWeekend: "Weekend"
        case .nextWeek: "Next Week"
        case .later: "Later"
        }
    }

    var symbol: String {
        switch self {
        case .today: "sun.max.fill"
        case .tomorrow: "sunrise.fill"
        case .thisWeekend: "sofa.fill"
        case .nextWeek: "calendar"
        case .later: "moon.zzz.fill"
        }
    }

    var color: Color {
        switch self {
        case .today: .yellow
        case .tomorrow: .orange
        case .thisWeekend: .teal
        case .nextWeek: .red
        case .later: .indigo
        }
    }

    /// What the tile shows under its name, as the web's hints do.
    var hint: String {
        let today = CalendarDate.today
        let sunday = CalendarDate.adding(days: (7 - Calendar.current.component(.weekday, from: Date()) + 1) % 7, to: today)
        switch self {
        case .today: return CalendarDate.label(today).replacingOccurrences(of: "Today", with: Self.weekday(today))
        case .tomorrow: return Self.weekday(CalendarDate.adding(days: 1, to: today))
        case .thisWeekend: return "by " + CalendarDate.label(sunday)
        case .nextWeek: return "by " + CalendarDate.label(CalendarDate.adding(days: 7, to: sunday))
        case .later: return ""
        }
    }

    private static func weekday(_ date: String) -> String { CalendarDate.date(date)?.formatted(.dateTime.weekday(.abbreviated)) ?? "" }
}

/// SCH-02: repeats the schedule accepts, as the web's normalizer reads them. Returns nil for text it rejects.
func normalizedRepeat(_ input: String) -> String? {
    let text = input.trimmingCharacters(in: .whitespaces).lowercased().split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
    if ["daily", "weekdays", "weekly", "monthly", "yearly"].contains(text) { return text }
    let days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
    if text.hasPrefix("weekly ") {
        let chosen = text.dropFirst(7).split(separator: ",").map { String($0.trimmingCharacters(in: .whitespaces).prefix(3)) }
        guard !chosen.isEmpty, chosen.allSatisfy(days.contains) else { return nil }
        var unique: [String] = []
        for day in chosen where !unique.contains(day) { unique.append(day) }
        return "weekly " + unique.joined(separator: ",")
    }
    let parts = text.split(separator: " ")
    guard parts.count == 2, let count = Int(parts[0]), count >= 1 else { return nil }
    let unit = parts[1].hasSuffix("s") ? String(parts[1].dropLast()) : String(parts[1])
    guard ["day", "week", "month", "year"].contains(unit) else { return nil }
    return "\(count) \(unit)\(count == 1 ? "" : "s")"
}

/// The fields of a todo, in the order Details lists them (TDO-05). One model drives the page's chips, the Details rows and their editors.
enum TodoField: String, CaseIterable, Hashable {
    case status, description, schedule, reminder, blocked, review, next, url, links, assignee

    var title: String {
        switch self {
        case .status: "Status"
        case .description: "Description"
        case .schedule: "Schedule"
        case .reminder: "Reminder"
        case .blocked: "Blocked"
        case .review: "Review Ask"
        case .next: "Next Action"
        case .url: "URL"
        case .links: "Links"
        case .assignee: "Assignee"
        }
    }

    var symbol: String {
        switch self {
        case .status: "square.righthalf.filled"
        case .description: "text.alignleft"
        case .schedule: "calendar"
        case .reminder: "bell.fill"
        case .blocked: "nosign"
        case .review: "person.fill.questionmark"
        case .next: "arrow.forward.circle"
        case .url: "link"
        case .links: "link.badge.plus"
        case .assignee: "sparkles"
        }
    }

    var color: Color {
        switch self {
        case .status: .blue
        case .description: .gray
        case .schedule: .red
        case .reminder: .orange
        case .blocked: .orange
        case .review: .purple
        case .next: .green
        case .url: .blue
        case .links: .teal
        case .assignee: .purple
        }
    }

    /// The fields Add Field offers when the todo has no value for them; an agent comes from Message Agent.
    static let addable: [TodoField] = [.description, .schedule, .reminder, .blocked, .review, .next, .url, .links]

    /// What the field holds, or nil when it is not set.
    func value(of todo: TodoDetail) -> String? {
        let fm = todo.item.frontmatter
        switch self {
        case .status: return TodoField.status(of: todo.item).label
        case .description: return fm["description"]?.string
        case .schedule: return Schedule(fm)?.summary
        case .reminder: return fm["reminder"]?["at"]?.string.map(CalendarDate.reminderLabel)
        case .blocked:
            let reason = fm["blocked"]?["reason"]?.string
            let blocker = todo.blocker.map { "Blocked by \($0.label)" } ?? (fm["blocked"]?["by"]?.string == nil ? nil : "Unavailable blocker")
            return [reason, blocker].compactMap { $0 }.joined(separator: "\n").trimmed
        case .review: return fm["review"]?["ask"]?.string
        case .next: return fm["next"]?.string
        case .url: return fm["url"]?.string
        case .links:
            guard case .array(let links)? = fm["links"] else { return nil }
            return links.compactMap(\.string).joined(separator: "\n").trimmed
        case .assignee: return todo.assignee?.label
        }
    }

    /// The patch that takes the value away; nil for Status, which a todo always has.
    var clearing: TodoPatch? {
        switch self {
        case .status: nil
        case .links: ["links": .strings([])]
        default: [patchKey: .null]
        }
    }

    private var patchKey: String {
        switch self {
        case .review: "review"
        default: rawValue
        }
    }

    /// The status a todo's own field holds, which the glyph shows only when nothing else wins over it (TDO-02).
    static func status(of item: OriItem) -> TodoState {
        let state = TodoState(rawValue: item.frontmatter["status"]?.string?.lowercased() ?? "") ?? .ready
        return settable.contains(state) ? state : .ready
    }

    static var settable: [TodoState] { TodoState.settable }
}

/// The session state's colour in a dot (AGT-02).
func sessionColor(_ state: String) -> Color {
    switch state {
    case "working": .green
    case "permission", "question", "blocked": .orange
    case "failed": .red
    case "watching": .yellow
    default: .blue
    }
}

struct FieldBadge: View {
    let symbol: String
    let color: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 28, height: 28)
            .background(color, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

struct FieldChip: View {
    let symbol: String
    let text: String
    var tint: Color? = nil
    var dot: Color? = nil

    var body: some View {
        Label {
            Text(text)
        } icon: {
            if let dot {
                Circle().fill(dot).frame(width: 8, height: 8)
            } else {
                Image(systemName: symbol).imageScale(.small)
            }
        }
        .font(.subheadline)
        .lineLimit(1)
        .foregroundStyle(tint ?? .primary)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color(.tertiarySystemFill), in: Capsule())
    }
}
