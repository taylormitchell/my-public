import AppIntents
import SwiftUI
import WidgetKit

@main
struct OriWidgets: WidgetBundle {
    var body: some Widget { TodayWidget() }
}

/// Today's open todos (`views/today`) from the snapshot the app writes (`TodaySnapshot`), in Today's order: the glyph completes a todo, a title opens it, `+` opens Today with a new draft, anywhere else opens Today.
struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "OriToday", provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Today's todos in Ori.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct TodayEntry: TimelineEntry {
    let date: Date
    let snapshot: TodaySnapshot?
}

/// The app reloads the widget when Today changes; the timeline also asks again every half hour and at midnight, when an old snapshot starts showing its age.
struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry {
        TodayEntry(date: Date(), snapshot: TodaySnapshot(written: Date(), day: "", rows: [
            .init(path: "a", title: "Water the plants", state: .ready),
            .init(path: "b", title: "Call the bank", state: .active, overdue: "Dec 3"),
            .init(path: "c", title: "Book the dentist", state: .ready),
        ]))
    }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(context.isPreview && TodaySnapshot.read() == nil ? placeholder(in: context) : TodayEntry(date: Date(), snapshot: TodaySnapshot.read()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        let now = Date()
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86_400))
        let snapshot = TodaySnapshot.read()
        let entries = [TodayEntry(date: now, snapshot: snapshot), TodayEntry(date: midnight, snapshot: snapshot)]
        completion(Timeline(entries: entries, policy: .after(min(now.addingTimeInterval(1_800), midnight))))
    }
}

/// Queues the todo for the app to complete (`TodaySnapshot.queueCompletion`); the widget leaves it out at once, and the app completes it the next time it runs.
struct CompleteTodoIntent: AppIntent {
    static let title: LocalizedStringResource = "Complete Todo"
    static let isDiscoverable = false

    @Parameter(title: "Path") var path: String

    init() {}
    init(path: String) { self.path = path }

    func perform() async throws -> some IntentResult {
        TodaySnapshot.queueCompletion(path)
        return .result()
    }
}

struct TodayWidgetView: View {
    let entry: TodayEntry
    @Environment(\.widgetFamily) private var family

    private var rows: [TodaySnapshot.Row] { entry.snapshot?.rows ?? [] }
    private var fits: Int {
        switch family {
        case .systemSmall: 5
        case .systemMedium: 4
        default: 12
        }
    }
    private var small: Bool { family == .systemSmall }

    var body: some View {
        VStack(alignment: .leading, spacing: small ? 4 : 6) {
            header
            if let snapshot = entry.snapshot {
                if rows.isEmpty {
                    Spacer()
                    Text("Nothing left today").font(.subheadline).foregroundStyle(.secondary)
                } else {
                    let shown = rows.prefix(rows.count > fits ? fits - 1 : fits)
                    ForEach(shown) { row in line(row) }
                    if rows.count > shown.count {
                        Text("+\(rows.count - shown.count) more").font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 0)
                if let age = age(snapshot) {
                    Text(age).font(.caption2).foregroundStyle(.tertiary)
                }
            } else {
                Spacer()
                Text("Open Ori to load Today").font(.subheadline).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(TodaySnapshot.link(show: TodaySnapshot.page))
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            Image(systemName: "sun.max.fill").foregroundStyle(.yellow).font(.subheadline)
            Text("Today").font(.headline)
            if entry.snapshot != nil {
                Text("\(rows.count)").font(.headline).foregroundStyle(.secondary)
            }
            Spacer()
            if !small {
                Link(destination: TodaySnapshot.link(new: TodaySnapshot.page)) {
                    Image(systemName: "plus.circle.fill").font(.title3).foregroundStyle(.tint)
                }
                .accessibilityLabel("New todo on Today")
            }
        }
    }

    @ViewBuilder private func line(_ row: TodaySnapshot.Row) -> some View {
        HStack(spacing: 6) {
            if small {
                glyph(row, size: 14)
            } else {
                Button(intent: CompleteTodoIntent(path: row.path)) { glyph(row, size: 18) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Complete \(row.title)")
            }
            label(row)
        }
    }

    /// Red when overdue, the same mark the row's chip gives in the app.
    private func glyph(_ row: TodaySnapshot.Row, size: CGFloat) -> some View {
        TodoGlyph(state: row.state, agent: row.agent, mark: row.mark, size: size)
            .foregroundStyle(row.overdue == nil ? Color.primary : Color.red)
    }

    @ViewBuilder private func label(_ row: TodaySnapshot.Row) -> some View {
        let text = HStack(spacing: 4) {
            Text(row.title).font(small ? .caption : .subheadline).lineLimit(1)
            if let overdue = row.overdue, !small {
                Text(overdue).font(.caption2.weight(.medium)).foregroundStyle(.red)
            }
            Spacer(minLength: 0)
        }
        if small {
            text
        } else {
            Link(destination: TodaySnapshot.link(show: row.path)) { text }
        }
    }

    /// When the snapshot is from an earlier day or over three hours old, since only the app refreshes it.
    private func age(_ snapshot: TodaySnapshot) -> String? {
        let old = entry.date.timeIntervalSince(snapshot.written) > 3 * 3_600
        guard old || snapshot.day != Self.day(entry.date) else { return nil }
        let sameDay = Calendar.current.isDate(snapshot.written, inSameDayAs: entry.date)
        return "As of " + snapshot.written.formatted(sameDay ? .dateTime.hour().minute() : .dateTime.month(.abbreviated).day().hour().minute())
    }

    private static func day(_ date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }
}
