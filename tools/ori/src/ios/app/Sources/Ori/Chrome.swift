import SwiftUI

extension TodoState {
    static let settable: [TodoState] = [.ready, .active, .backlog, .done, .closed]

    var symbol: String {
        switch self {
        case .ready: "square"
        case .active: "square.righthalf.filled"
        case .backlog: "square.dashed"
        case .done: "checkmark.square.fill"
        case .closed: "xmark.square.fill"
        case .blocked: "nosign"
        case .scheduled: "clock"
        case .review: "smallcircle.filled.circle"
        }
    }
}

/// The trailing chevron that expands or folds a row in place.
struct Disclosure: View {
    var open: Bool

    var body: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(open ? 90 : 0))
            .frame(width: 24, height: 28)
    }
}

/// The chevron at the right end of a row with children: expands or folds them in place, on a 44-point target of its own so a press never opens the row.
struct DisclosureButton: View {
    let open: Bool
    let label: String
    let press: () -> Void

    var body: some View {
        Button(action: press) { Disclosure(open: open).contentShape(Rectangle().inset(by: -10)) }
            .buttonStyle(.plain)
            .accessibilityLabel("\(open ? "Collapse" : "Expand") \(label)")
    }
}

/// "N filtered": entries the view's filter hides, one tap from showing.
struct FilteredRow: View {
    let count: Int
    var revealed = false

    var body: some View {
        HStack {
            Text("\(count) filtered").foregroundStyle(.secondary)
            Spacer()
            Text(revealed ? "Hide" : "Show").foregroundStyle(.tint)
        }
        .font(.subheadline)
        .padding(.leading, 40)
        .contentShape(Rectangle())
    }
}

extension View {
    /// A container's title on the same line as Back: bold and leading, the route as `caption` under it, and a tap opens `menu` for Up (NAV-04); its width is capped so the trailing buttons are not pushed into the bar's overflow menu on a 402-point phone. The system's inline-large mode still draws the title below the bar on iOS 26, so this places it as a toolbar item.
    func inlineTitle<Items: View>(_ title: String, caption: String?, menuEnabled: Bool = true, @ViewBuilder menu: () -> Items) -> some View {
        let items = menu()
        return navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Color.clear.frame(width: 1) }
                ToolbarItem(placement: .topBarLeading) {
                    Menu { items } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(title).font(.title3.bold()).foregroundStyle(.primary)
                            if let caption {
                                Text(caption).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .lineLimit(1)
                        .frame(maxWidth: UIScreen.main.bounds.width * 0.42, alignment: .leading)
                    }
                    .disabled(!menuEnabled)
                }
                .sharedBackgroundVisibility(.hidden)
            }
    }
}

extension OriStore {
    /// The folders an item lives in as its Location names them: `areas › family`.
    func locationLabel(of path: String) -> String {
        let folders = Array(path.split(separator: "/").map(String.init).dropLast())
        return ([""] + folders.indices.map { folders[...$0].joined(separator: "/") }).map { label(of: $0) }.joined(separator: " › ")
    }
}

/// The Location link of a page opened through a symlink or query (NAV-03): in the title menu, it opens the item where it lives.
struct LocationLink: View {
    let path: String
    let open: () -> Void
    @EnvironmentObject private var store: OriStore

    var body: some View {
        Section("Location") {
            Button(action: open) { Label(store.locationLabel(of: path), systemImage: "folder") }
        }
    }
}
