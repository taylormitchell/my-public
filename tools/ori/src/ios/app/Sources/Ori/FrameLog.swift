import UIKit

/// Test mode's record of what a composing page's list shows, for UI tests that check no row flickers (EDT-09): one line per
/// change, `frame <TAB> page <TAB> row keys <TAB> pending id=created path <TAB> draft id`, where the frame is a
/// `CADisplayLink` count, in `frames.log` in the run directory. Several lines in one frame are body evaluations; the last
/// is what the frame drew. The link runs only while a page is composing, so the app goes idle for XCUITest otherwise.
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
        let composer = OriComposer.shared
        link?.isPaused = composer.page == nil
        let pending = composer.pending.map { "\($0.id.uuidString)=\($0.created ?? "")" }
        let line = [page, rows.map(\.id).joined(separator: ","), pending.joined(separator: ","), composer.draft?.id.uuidString ?? ""].joined(separator: "\t")
        guard line != last else { return }
        last = line
        handle?.write(Data("\(frame)\t\(line)\n".utf8))
    }
}
