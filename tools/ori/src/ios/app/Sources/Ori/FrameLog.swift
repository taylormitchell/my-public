import UIKit

/// Test mode's record of what a page's list shows while something is composed or saved, for UI tests that check no row
/// flickers (EDT-09, ORI-217): one line per change, `frame <TAB> page <TAB> drawn row ids <TAB> submitted draft ids <TAB>
/// open draft id <TAB> row labels`, where the frame is a `CADisplayLink` count and the labels are separated by U+001F, in
/// `frames.log` in the run directory. Several lines in one frame are body evaluations; the last is what the frame drew. The
/// link runs only while compose has an open draft, a submitted one or an edit, so the app goes idle for XCUITest otherwise.
@MainActor
final class FrameLog: NSObject {
    static let shared: FrameLog? = TestMode.directory.map { FrameLog(file: $0.appendingPathComponent("frames.log")) }

    private let handle: FileHandle?
    private var link: CADisplayLink?
    private var frame = 0
    private var last: String?

    private init(file: URL) {
        FileManager.default.createFile(atPath: file.path, contents: nil)
        handle = try? FileHandle(forWritingTo: file)
        super.init()
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.isPaused = true
        link?.add(to: .main, forMode: .common)
    }

    @objc private func tick() { frame += 1 }

    func note(page: String, rows: [OriRow]) {
        let state = OriComposer.shared.state
        let pending = (state["pending"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        let open = ((state["open"] as? [String: Any])?["draft"] as? [String: Any])?["id"] as? String ?? ""
        link?.isPaused = open.isEmpty && pending.isEmpty && (state["edits"] as? [Any] ?? []).isEmpty
        let labels = rows.map { $0.shown.components(separatedBy: .newlines).joined(separator: " ").replacingOccurrences(of: "\t", with: " ") }
        let line = [page, rows.map(\.drawn).joined(separator: ","), pending.joined(separator: ","), open, labels.joined(separator: "\u{1F}")].joined(separator: "\t")
        guard line != last else { return }
        last = line
        handle?.write(Data("\(frame)\t\(line)\n".utf8))
    }
}

extension OriRow {
    /// The text the row's label draws.
    var shown: String {
        switch kind {
        case .heading(let item, _, _, _): node?.label(or: item.headingText) ?? item.headingText
        case .text(let item, _): node?.label(or: item.renderedText ?? "") ?? ""
        case .item(let row): node?.label(or: row.item.label) ?? row.item.label
        case .draft: node?.part(.label)?.text ?? ""
        default: ""
        }
    }
}
