import ImageIO
import OriCore
import SwiftUI

/// A script running as a page: a workspace file named `<name>.rune.js`, whose `render(view, page)` Rune draws (`core/src/rune_page.rs`). The files ending in `.js` beside it are what it can `require`.
/// It runs again whenever sync brings a new version. A version that fails leaves the last one that worked on screen, with the error under it. Rune starts only when such a page opens.
/// `ori.open("<path>?gift=ring")` opens a script with `page.query.gift`, as a page of its own on the stack.
struct RunePage: View {
    let route: String
    @EnvironmentObject private var workspace: Workspace
    @EnvironmentObject private var backends: Backends
    @EnvironmentObject private var store: OriStore
    @EnvironmentObject private var nav: OriNav
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var session: RuneSession
    @State private var words = ""

    /// How often the page asks for changes while it is in front, so an edit made elsewhere shows soon; every other page waits for the app's 15-second timer.
    private static let syncEvery = Duration.seconds(3)

    init(route: String) {
        self.route = route
        _session = StateObject(wrappedValue: RuneSession(route: route))
    }

    static func serves(_ route: String) -> Bool { path(of: route).hasSuffix(".rune.js") }
    static func path(of route: String) -> String { String(route.prefix { $0 != "?" }) }

    var body: some View {
        RuneHost(session: session, active: scenePhase != .background)
            .ignoresSafeArea(edges: .bottom)
            .ignoresSafeArea(.keyboard)
            .background(Color(.systemGroupedBackground))
            .modifier(ScriptSearch(prompt: session.searchPrompt, words: $words))
            .onChange(of: words) { _, words in session.search(words) }
            .safeAreaInset(edge: .bottom, spacing: 0) { if let error = session.error { problem(error) } }
            .navigationTitle(session.title ?? String((session.path as NSString).lastPathComponent.dropLast(".rune.js".count)))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                session.start(store: store, nav: nav, engine: OriBackend.chosen.runsOnPhone ? backends.rust : nil)
                if session.query.isEmpty { store.noteOpened(session.path) }
            }
            .onReceive(workspace.changed) { session.reload() }
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    try? await Task.sleep(for: Self.syncEvery)
                    if !Task.isCancelled { await workspace.sync("timer") }
                }
            }
            .traced(session.path, session.error.map(PageSeen.error) ?? PageSeen(blank: false, text: "shows a script"))
            .banner()
    }

    private func problem(_ error: String) -> some View {
        Label(error, systemImage: "exclamationmark.triangle.fill")
            .font(.footnote.monospaced())
            .lineLimit(6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(.red.opacity(0.18), in: .rect(cornerRadius: 12))
            .background(.regularMaterial, in: .rect(cornerRadius: 12))
            .padding(12)
            .accessibilityIdentifier("script-error")
    }
}

private struct ScriptSearch: ViewModifier {
    let prompt: String?
    @Binding var words: String

    func body(content: Content) -> some View {
        if let prompt { content.searchable(text: $words, prompt: prompt).autocorrectionDisabled().textInputAutocapitalization(.never) } else { content }
    }
}

/// One open script: its sources, what it asks of Ori, and what its bar shows.
@MainActor
final class RuneSession: ObservableObject {
    let path: String
    let query: [String: String]
    @Published private(set) var title: String?
    @Published private(set) var searchPrompt: String?
    @Published private(set) var error: String?

    /// The view on screen, 0 before there is one. SwiftUI can make the view again (it does when the search field appears), and each one runs the script itself.
    private var id: UInt64 = 0
    private var loaded: [String: String]?
    private var words = ""
    private var store: OriStore?
    private var nav: OriNav?
    private var files: PageScheme?
    private static var last: UInt64 = 0
    private static var open: [UInt64: Weak] = [:]
    private struct Weak { weak var session: RuneSession? }

    init(route: String) {
        path = RunePage.path(of: route)
        let items = URLComponents(string: "?" + route.dropFirst(path.count + 1))?.queryItems ?? []
        query = Dictionary(items.map { ($0.name, $0.value ?? "") }) { _, last in last }
    }

    deinit {
        let id = id
        ori_rune_close(id)
        Task { @MainActor in Self.open[id] = nil }
    }

    func start(store: OriStore, nav: OriNav, engine: RustEngine?) {
        self.store = store
        self.nav = nav
        if files == nil { files = PageScheme(engine: engine, onUnreachable: {}) }
        reload()
    }

    fileprivate func makeView() -> UIView {
        close()
        Self.last += 1
        id = Self.last
        Self.open[id] = Weak(session: self)
        let query = String(decoding: (try? JSONEncoder().encode(query)) ?? Data("{}".utf8), as: UTF8.self)
        let raw = ori_rune_view(id, query) { page, call, kind, body in
            guard let kind, let body else { return }
            let (what, details) = (String(cString: kind), Data(String(cString: body).utf8))
            Task { @MainActor in RuneSession.open[page]?.session?.heard(what, page: page, call: call, body: details) }
        }
        loaded = nil
        if store != nil { reload() }
        if !words.isEmpty { search(words) }
        return Unmanaged<UIView>.fromOpaque(raw!).takeRetainedValue()
    }

    private func close() {
        ori_rune_close(id)
        Self.open[id] = nil
    }

    /// Runs the script again when its folder's scripts are not the ones running.
    func reload() {
        let folder = Workspace.replicaRoot.appending(path: path).deletingLastPathComponent()
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { $0.hasSuffix(".js") }
        let sources = names.reduce(into: [String: String]()) { $0[$1] = try? String(contentsOf: folder.appending(path: $1), encoding: .utf8) }
        let entry = (path as NSString).lastPathComponent
        guard sources[entry] != nil else {
            if loaded == nil { error = "\(path) is not on this iPhone" }
            return
        }
        guard id != 0, sources != loaded else { return }
        loaded = sources
        Fresh.mark("script load \(entry)")
        guard let body = try? JSONSerialization.data(withJSONObject: ["entry": entry, "files": sources]) else { return }
        ori_rune_load(id, String(decoding: body, as: UTF8.self))
    }

    func search(_ words: String) {
        self.words = words
        ori_rune_search(id, words)
    }

    private func heard(_ kind: String, page: UInt64, call: UInt64, body: Data) {
        let value = try? JSONSerialization.jsonObject(with: body, options: .fragmentsAllowed)
        switch kind {
        case "bar":
            let bar = value as? [String: Any]
            title = bar?["title"] as? String
            searchPrompt = query.isEmpty ? bar?["search"] as? String : nil
        case "error":
            error = value as? String
            if let error { Trace.shared.note("error", "script \(path): \(error)") }
        case "open":
            if let path = value as? String { nav?.path.append(RunePage.serves(path) ? OriRoute.file(path) : OriRoute.page(path)) }
        case "image":
            guard let image = value as? [String: Any], let key = image["key"] as? String, let path = image["path"] as? String else { return }
            Task { await draw(key, on: page, path: path, width: image["width"] as? Int ?? 1200) }
        default:
            let arguments = (value as? [Any] ?? []).map { $0 as? String }
            Task {
                do {
                    let answer = try await perform(kind, arguments)
                    ori_rune_answer(page, call, answer, nil)
                } catch { ori_rune_answer(page, call, nil, error.localizedDescription) }
            }
        }
    }

    /// What a script can ask, answered through the engine as the screens' own calls are. Reading only, so far.
    private func perform(_ name: String, _ arguments: [String?]) async throws -> String {
        guard let store, let path = arguments.first ?? nil else { throw OriError(message: "ori.\(name) needs a path") }
        func call(_ operation: String, _ body: [String: String]) async throws -> Data { try await store.api.transport.call(operation, body: JSONEncoder().encode(body)) }
        switch name {
        case "list":
            let listing = try JSONSerialization.jsonObject(with: await call("/list", ["path": path])) as? [String: Any]
            return String(decoding: try JSONSerialization.data(withJSONObject: listing?["entries"] ?? []), as: UTF8.self)
        case "read":
            let file = try await store.api.readFile(path)
            guard let text = file.content else { throw OriError(message: "\(path) is not a text file") }
            guard !file.truncated else { throw OriError(message: "\(path) is too long to read") }
            return String(decoding: try JSONEncoder().encode(text), as: UTF8.self)
        default: throw OriError(message: "ori.\(name) is not something Ori can do")
        }
    }

    private func draw(_ key: String, on page: UInt64, path: String, width: Int) async {
        guard let files, var url = URLComponents(url: PageScheme.url(path), resolvingAgainstBaseURL: false) else { return }
        // The door resizes to these widths.
        url.queryItems = [URLQueryItem(name: "width", value: String([320, 640, 960].first { $0 >= width } ?? 960))]
        let served = await files.serve(URLRequest(url: url.url!))
        guard served.status < 400 else { return Trace.shared.note("error", "script \(self.path): \(path) got \(served.status)") }
        guard let image = await Task.detached(operation: { Self.pixels(served.body, width: width) }).value else { return Trace.shared.note("error", "script \(self.path): \(path) is not an image") }
        image.rgba.withUnsafeBufferPointer { ori_rune_image(page, key, UInt32(image.width), UInt32(image.height), $0.baseAddress) }
    }

    private nonisolated static func pixels(_ data: Data, width: Int) -> (width: Int, height: Int, rgba: [UInt8])? {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: width * 2] as [CFString: Any] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
        var rgba = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let drawn = rgba.withUnsafeMutableBytes { bytes in
            guard let context = CGContext(data: bytes.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return true
        }
        return drawn ? (image.width, image.height, rgba) : nil
    }
}

/// The Rune view, drawing only while its page is on screen and the app is in front.
private struct RuneHost: UIViewControllerRepresentable {
    let session: RuneSession
    let active: Bool

    func makeUIViewController(context: Context) -> Controller { Controller(session: session) }
    func updateUIViewController(_ controller: Controller, context: Context) { controller.active = active }

    final class Controller: UIViewController {
        private let session: RuneSession
        /// True until the page first leaves: a view paused before it appears never starts drawing.
        private var visible = true { didSet { settle() } }
        var active = true { didSet { settle() } }
        private var running = true

        init(session: RuneSession) {
            self.session = session
            super.init(nibName: nil, bundle: nil)
        }

        required init?(coder: NSCoder) { fatalError("made in code") }

        override func loadView() { view = session.makeView() }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            visible = true
        }

        override func viewDidDisappear(_ animated: Bool) {
            super.viewDidDisappear(animated)
            visible = false
        }

        override func didReceiveMemoryWarning() {
            super.didReceiveMemoryWarning()
            rune_ios_view_memory_warning(Unmanaged.passUnretained(view).toOpaque())
        }

        private func settle() {
            guard isViewLoaded, running != (visible && active) else { return }
            running = visible && active
            let raw = Unmanaged.passUnretained(view!).toOpaque()
            if running { rune_ios_view_resume(raw) } else { rune_ios_view_pause(raw) }
        }
    }
}
