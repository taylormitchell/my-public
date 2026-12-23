import SwiftUI

/// The one sheet a screen shows over the stack. Any view presents one with `presenter.sheet = ...`; each case's view lives in its own file.
enum OriSheet: Identifiable {
    case details(path: String, field: String? = nil, via: String? = nil)
    case schedule(paths: [String])
    case messageAssignee(paths: [String])
    case assign(paths: [String])
    case linkDetails(paths: [String])
    case pluginCommand(id: String, paths: [String])
    case addComment(path: String, about: String? = nil)
    case commands(paths: [String])
    case move(paths: [String], operation: MoveOperation = .move, rows: [MoveRow]? = nil)
    case newQuery(parent: String)
    case filter(path: String)
    case settings
    case help
    case syncSetup

    var id: String { String(describing: self) }
}

@MainActor
final class OriPresenter: ObservableObject {
    @Published var sheet: OriSheet? { didSet { if sheet?.id != oldValue?.id { Trace.shared.note("show", sheet.map { "sheet \($0.id.prefix { $0 != "(" })" } ?? "sheet closed") } } }
    /// The palette the search pill opened, over the page it was opened on (nil on Home).
    @Published var palette: PaletteOpening? { didSet { if (palette == nil) != (oldValue == nil) { Trace.shared.note("show", palette == nil ? "search closed" : "search") } } }
    /// The opened page whose item the Move sheet is moving, which the stack then follows to its new path.
    var followMove: (path: String, file: Bool)?
}

struct OriSheetView: View {
    let sheet: OriSheet

    var body: some View {
        switch sheet {
        case .details(let path, let field, let via): OriDetailsSheet(path: path, field: field, via: via)
        case .schedule(let paths): OriScheduleSheet(paths: paths)
        case .messageAssignee(let paths): OriMessageAssigneeSheet(paths: paths)
        case .assign(let paths): OriAssignSheet(paths: paths)
        case .linkDetails(let paths): OriLinkDetailsSheet(paths: paths)
        case .pluginCommand(let id, let paths): OriPluginCommandSheet(id: id, paths: paths)
        case .addComment(let path, let about): OriAddCommentSheet(path: path, about: about)
        case .commands(let paths): OriCommandSheet(paths: paths)
        case .move(let paths, let operation, let rows): OriMoveSheet(paths: paths, operation: operation, rows: rows)
        case .newQuery(let parent): OriNewQuerySheet(parent: parent)
        case .filter(let path): OriFilterSheet(path: path)
        case .settings: OriSettingsSheet()
        case .help: OriHelpSheet()
        case .syncSetup: SyncSetupSheet()
        }
    }
}

/// What a sheet shows until its step builds it.
struct NotBuiltYet: View {
    let name: String
    var body: some View { ContentUnavailableView(name, systemImage: "hammer", description: Text("Not built yet")) }
}
