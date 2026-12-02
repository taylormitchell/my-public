import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The long-press lift (PLC-05), as in Reminders and Files: holding a row shows its menu, and moving lifts the row into a drag, which is how iOS pairs a context menu and a drag on one hold. The drop is the placement rule `ori-view` shares with the web and the TUI (`drag-candidates`, `resolveDrop`, `drop`, `flat-drag`, `flat-drop`): the gap comes from the finger's height, the depth from how far it moved sideways (one level per row indent), and over the middle of a folder or todo it goes inside. A query's results and a grouped page's rows move along their flat order, into another group too.
///
/// A List's collection view takes every drop over its cells, so the lift stands in front of the collection view's own drop delegate (`LiftDropDelegate`) and forwards whatever is not a lift to it; the collection view still scrolls at its edges during the drag.
@MainActor
final class RowLift: ObservableObject {
    static let indent: CGFloat = 28
    /// `-oriLift NO` turns the lift off. The UI tests launch so, except the lift tests: while a row can drag, XCUITest waits 60 s for the app to go idle each time a row's menu opens.
    static let enabled = UserDefaults.standard.string(forKey: "oriLift") != "NO"

    /// Where the drop line shows, in window coordinates: its height and where it starts.
    @Published private(set) var line: CGPoint?
    /// The collapsed container a drop goes into, which shows a frame instead of the line.
    @Published private(set) var into: CGRect?
    /// The frames of the rows on screen, by key, in window coordinates.
    var frames: [String: CGRect] = [:]
    var runner: CommandRunner?
    private var drag: Drag?
    private weak var collection: UICollectionView?
    private lazy var delegate = LiftDropDelegate(lift: self)
    private let touchDown = TouchDown()

    private struct Drag {
        let row: OriRow
        var start: CGPoint?
        var drop: Drop?
    }

    private enum Drop {
        case listing(DropTargetInfo, opens: DisclosureKey?)
        case flat(above: String?, below: String?)
    }

    var dragging: Bool { drag != nil }

    func begin(_ row: OriRow) -> NSItemProvider {
        drag = Drag(row: row, start: touchDown.point)
        if let collection { delegate.install(on: collection) }
        return NSItemProvider(object: row.id as NSString)
    }

    /// Finds the collection view a row of the list sits in.
    func attach(from view: UIView) {
        guard collection == nil else { return }
        var next = view.superview
        while let current = next, !(current is UICollectionView) { next = current.superview }
        guard let found = next as? UICollectionView else { return }
        collection = found
        found.addGestureRecognizer(touchDown)
        delegate.install(on: found)
    }

    func update(_ location: CGPoint) {
        guard var drag, let store = runner?.store else { return }
        let start = drag.start ?? location
        drag.start = start
        drag.drop = nil
        var line: CGPoint?, into: CGRect?
        let row = drag.row
        let data = store.rowData()
        if let flat = store.source.flatDrag(row.page, data: data, key: row.id) {
            let span = flat.keys.compactMap { frames[$0] }
            let inside = span.contains { location.y >= $0.minY } && span.contains { location.y <= $0.maxY }
            let keys = flat.keys.filter { $0 != row.id }
            if let gap = gap(keys, location.y), !flat.confined || inside {
                drag.drop = .flat(above: gap > 0 ? keys[gap - 1] : nil, below: gap < keys.count ? keys[gap] : nil)
                line = lineAt(keys, gap, depth: row.depth)
            }
        } else if let found = store.source.dragCandidates(row.page, data: data, key: row.id) {
            let rows = found.rows, keys = rows.map(\.key)
            var at: (gap: Int, depth: Int)?
            if let over = rows.firstIndex(where: { candidate in candidate.container && frames[candidate.key].map { abs($0.midY - location.y) < $0.height / 4 } == true }) {
                at = (over + 1, rows[over].depth + 1)
            } else if let gap = gap(keys, location.y) {
                var depth = row.depth + Int((location.x - start.x) / Self.indent)
                let above = gap > 0 ? frames[keys[gap - 1]] : nil, below = gap < keys.count ? frames[keys[gap]] : nil
                let near = { (edge: CGFloat, rect: CGRect) in abs(location.y - edge) <= min(8, rect.height / 4) }
                if above.map({ near($0.maxY, $0) }) == true || below.map({ near($0.minY, $0) }) == true {
                    let aboveDepth = gap > 0 ? rows[gap - 1].depth : nil, belowDepth = gap < rows.count ? rows[gap].depth : nil
                    depth = min(aboveDepth ?? belowDepth ?? 0, belowDepth ?? aboveDepth ?? 0)
                }
                at = (gap, depth)
            }
            if let at, let target = store.source.resolveDrop(found.json, gap: at.gap, depth: at.depth, page: row.page.path) {
                if let held = target.into.flatMap({ held in held.expanded ? nil : rows.first { $0.key == held.key } }) {
                    drag.drop = .listing(target, opens: DisclosureKey(hostKind: "directory", hostPath: held.directoryPath, path: held.entryPath))
                    into = frames[held.key]?.insetBy(dx: -6, dy: -5)
                } else {
                    drag.drop = .listing(target, opens: nil)
                    line = lineAt(keys, at.gap, depth: target.depth)
                }
            }
        }
        self.drag = drag
        if self.line != line { self.line = line }
        if self.into != into { self.into = into }
    }

    /// The finger left the list: nothing drops until it comes back.
    func leave() {
        drag?.drop = nil
        line = nil
        into = nil
    }

    func end() {
        drag = nil
        line = nil
        into = nil
    }

    func drop() {
        defer { end() }
        guard let drag, let drop = drag.drop, let runner else { return }
        let store = runner.store, row = drag.row, data = store.rowData()
        let plan: RowPlacement?
        var opens: DisclosureKey?
        switch drop {
        case .flat(let above, let below):
            plan = store.source.flatDrop(row.page, data: data, key: row.id, selected: [], above: above, below: below)
        case .listing(let target, let key):
            plan = store.source.dropPlan(row.page, data: data, key: row.id, selected: [], target: target)
            opens = key
        }
        guard let plan, plan.kind != "none" else { return }
        runner.place(plan, failure: "Could not move", expanding: opens) {}
    }

    /// The gap among `keys` the finger is at: before the first row on screen whose middle is below it. Rows off screen keep their place in the order, so the gap is right however far the list scrolled.
    private func gap(_ keys: [String], _ y: CGFloat) -> Int? {
        let shown = keys.indices.filter { frames[keys[$0]] != nil }
        guard let last = shown.last else { return nil }
        return shown.first { frames[keys[$0]]!.midY >= y } ?? last + 1
    }

    private func lineAt(_ keys: [String], _ gap: Int, depth: Int) -> CGPoint? {
        let below = gap < keys.count ? frames[keys[gap]] : nil, above = gap > 0 ? frames[keys[gap - 1]] : nil
        guard let left = (below ?? above)?.minX else { return nil }
        let y = switch (above, below) {
        case let (above?, below?): (above.maxY + below.minY) / 2
        case let (nil, below?): below.minY - 4
        case let (above?, nil): above.maxY + 4
        default: CGFloat(0)
        }
        return CGPoint(x: left + CGFloat(depth) * Self.indent, y: y)
    }
}

/// Where the last touch on the list came down, which a drag's depth is measured from: a drag that starts from the open menu begins only once the finger is well away. It fails at once, so it takes no touches from anything else.
final class TouchDown: UIGestureRecognizer {
    private(set) var point: CGPoint?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        point = touches.first?.location(in: nil)
        state = .failed
    }
}

/// Stands in front of the delegate SwiftUI gives the List's collection view: a lift's drop goes to `RowLift`, and everything else to SwiftUI's delegate.
@MainActor
final class LiftDropDelegate: NSObject, UICollectionViewDropDelegate {
    private unowned let lift: RowLift
    private weak var original: UICollectionViewDropDelegate?

    init(lift: RowLift) { self.lift = lift }

    func install(on collection: UICollectionView) {
        guard collection.dropDelegate !== self else { return }
        original = collection.dropDelegate
        collection.dropDelegate = self
    }

    override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || original?.responds(to: selector) == true }
    override func forwardingTarget(for selector: Selector!) -> Any? { original }

    func collectionView(_ collectionView: UICollectionView, canHandle session: UIDropSession) -> Bool {
        lift.dragging || original?.collectionView?(collectionView, canHandle: session) ?? false
    }

    func collectionView(_ collectionView: UICollectionView, dropSessionDidUpdate session: UIDropSession, withDestinationIndexPath destinationIndexPath: IndexPath?) -> UICollectionViewDropProposal {
        guard lift.dragging else {
            return original?.collectionView?(collectionView, dropSessionDidUpdate: session, withDestinationIndexPath: destinationIndexPath) ?? UICollectionViewDropProposal(operation: .forbidden)
        }
        lift.update(session.location(in: collectionView.window ?? collectionView))
        return UICollectionViewDropProposal(operation: .move, intent: .unspecified)
    }

    func collectionView(_ collectionView: UICollectionView, performDropWith coordinator: UICollectionViewDropCoordinator) {
        guard lift.dragging else { return original?.collectionView(collectionView, performDropWith: coordinator) ?? () }
        lift.drop()
    }

    func collectionView(_ collectionView: UICollectionView, dropSessionDidExit session: UIDropSession) {
        if lift.dragging { lift.leave() } else { original?.collectionView?(collectionView, dropSessionDidExit: session) }
    }

    func collectionView(_ collectionView: UICollectionView, dropSessionDidEnd session: UIDropSession) {
        if lift.dragging { lift.end() } else { original?.collectionView?(collectionView, dropSessionDidEnd: session) }
    }
}

private struct RowLiftKey: EnvironmentKey { static let defaultValue: RowLift? = nil }

extension EnvironmentValues {
    /// The lift of the list a row is in; nil where rows do not drag, as in the grid layouts.
    var rowLift: RowLift? {
        get { self[RowLiftKey.self] }
        set { self[RowLiftKey.self] = newValue }
    }
}

extension View {
    /// Makes a page's list lift its rows, and draws the drop line or the frame of the folder a drop goes into.
    func rowLift(_ lift: RowLift, runner: CommandRunner) -> some View {
        overlay(alignment: .topLeading) { RowLiftIndicator(lift: lift) }
            .environment(\.rowLift, RowLift.enabled ? lift : nil)
            .onAppear { lift.runner = runner }
    }

    /// Lets a hold on the row lift it, where its list has a lift.
    @ViewBuilder func lifts(_ row: OriRow, _ lift: RowLift?) -> some View {
        if let lift { onDrag { lift.begin(row) } } else { self }
    }

    /// Reports the row's frame to the lift of its list, and finds the list's collection view.
    @ViewBuilder func liftRow(_ key: String, _ lift: RowLift?) -> some View {
        if let lift {
            onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { lift.frames[key] = $0 }
                .onDisappear { lift.frames[key] = nil }
                .background(CollectionFinder(lift: lift))
        } else {
            self
        }
    }
}

private struct CollectionFinder: UIViewRepresentable {
    let lift: RowLift

    func makeUIView(context: Context) -> Finder { Finder(lift: lift) }
    func updateUIView(_ view: Finder, context: Context) {}

    final class Finder: UIView {
        private weak var lift: RowLift?

        init(lift: RowLift) {
            self.lift = lift
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { lift?.attach(from: self) }
        }
    }
}

private struct RowLiftIndicator: View {
    @ObservedObject var lift: RowLift

    var body: some View {
        GeometryReader { proxy in
            let origin = proxy.frame(in: .global).origin
            if let line = lift.line {
                Capsule().fill(.tint).frame(width: max(40, proxy.size.width - (line.x - origin.x) - 16), height: 3).offset(x: line.x - origin.x, y: line.y - origin.y - 1.5)
                    .accessibilityIdentifier("drop-line")
            }
            if let into = lift.into {
                RoundedRectangle(cornerRadius: 8).stroke(.tint, lineWidth: 2).frame(width: into.width, height: into.height).offset(x: into.minX - origin.x, y: into.minY - origin.y)
                    .accessibilityIdentifier("drop-into")
            }
        }
        .allowsHitTesting(false)
    }
}
