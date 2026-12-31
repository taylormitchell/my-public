import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// An HTML file running as a page (FIL-05, ORI-124), as on the web and the desktop. It loads at `ori://workspace/api/fs/raw/<path>`, the web's raw URL on a scheme of the app's own, so the files beside it and its `/api/...` requests resolve as they do at Ori's web origin, and `PageScheme` answers them; `PageLinks` decides where its links go (FIL-12). When a request needs my-server and cannot reach it, a bar says so with Retry.
struct HTMLPage: View {
    let path: String
    /// The file's text once read. A new one reloads the page, unless the page has posted `"ori:follows-file"`: it takes changes in itself, as on the web.
    let version: String?
    @EnvironmentObject private var backends: Backends
    @EnvironmentObject private var nav: OriNav
    @State private var unreachable = false
    @State private var attempt = 0

    var body: some View {
        PageWebView(url: PageScheme.url(path), version: version, scheme: PageScheme(engine: OriBackend.chosen.runsOnPhone ? backends.rust : nil, onUnreachable: { unreachable = true }), open: { nav.openPage($0) })
            .id(attempt)
            .safeAreaInset(edge: .top, spacing: 0) {
                if unreachable {
                    HStack {
                        Label("Can't reach my-server. This page's data needs the tailnet.", systemImage: "wifi.exclamationmark").font(.footnote)
                        Spacer()
                        Button("Retry") {
                            unreachable = false
                            attempt += 1
                        }.font(.footnote.bold())
                    }
                        .padding(.horizontal).padding(.vertical, 8)
                        .background(.bar)
                        .accessibilityIdentifier("page-unreachable")
                }
            }
    }
}

private struct PageWebView: UIViewRepresentable {
    let url: URL
    let version: String?
    let scheme: PageScheme
    let open: (String) -> Void

    func makeCoordinator() -> PageLinks { PageLinks(page: url, open: open) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(scheme, forURLScheme: PageScheme.scheme)
        configuration.userContentController.add(PageErrors(page: url.lastPathComponent), name: "oriTrace")
        configuration.userContentController.addUserScript(WKUserScript(source: PageErrors.script, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        configuration.userContentController.add(context.coordinator, name: "oriPage")
        configuration.userContentController.addUserScript(WKUserScript(source: #"addEventListener("message", (event) => { if (event.source === window && event.data === "ori:follows-file") webkit.messageHandlers.oriPage.postMessage(event.data) })"#, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.isInspectable = true
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) { context.coordinator.show(version, in: view) }
}

/// Records the script errors of a page, which nothing shows on the phone.
private final class PageErrors: NSObject, WKScriptMessageHandler {
    static let script = """
    (() => { const send = (text) => window.webkit?.messageHandlers?.oriTrace?.postMessage(String(text).slice(0, 300))
    addEventListener("error", (event) => send(event.message ? `${event.message} at ${(event.filename || "").split("/").pop()}:${event.lineno}` : `could not load ${event.target?.src || event.target?.href || "a part"}`), true)
    addEventListener("unhandledrejection", (event) => send(`unhandled: ${event.reason?.message ?? event.reason}`)) })()
    """
    private let page: String
    private var sent = 0

    init(page: String) { self.page = page }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        sent += 1
        guard sent <= 20 else { return }
        Trace.shared.note("error", "web page \(page): \(message.body)")
    }
}

/// Decides where a page's navigations go (FIL-12): another workspace path opens as an Ori page, a change within the same file and anything in a frame inside the page stay in the page, and any other web or mail address opens outside Ori. A link that asks for a new window opens as any other, since the phone has no tabs.
final class PageLinks: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    enum Target: Equatable { case stay, path(String), outside }

    private let page: URL
    private let open: (String) -> Void

    init(page: URL, open: @escaping (String) -> Void) {
        self.page = page
        self.open = open
    }

    private var shown: String?
    private var followsFile = false

    @MainActor func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { followsFile = true }

    @MainActor func show(_ version: String?, in view: WKWebView) {
        guard let version, version != shown else { return }
        defer { shown = version }
        guard shown != nil, !followsFile else { return }
        view.reload()
    }

    @MainActor func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { Trace.shared.note("page", "web page \(page.lastPathComponent) loaded") }
    @MainActor func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { Trace.shared.note("error", "web page \(page.lastPathComponent): \(error.localizedDescription)") }
    @MainActor func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { Trace.shared.note("error", "web page \(page.lastPathComponent) did not start: \(error.localizedDescription)") }
    @MainActor func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { Trace.shared.note("error", "web page \(page.lastPathComponent): iOS ended its process, so it is blank") }

    @MainActor func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame != false, let url = action.request.url else { return .allow }
        return follow(url) ? .cancel : .allow
    }

    @MainActor func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { _ = follow(url) }
        return nil
    }

    /// Follows `url` unless it stays in the page, and reports whether it did.
    @MainActor private func follow(_ url: URL) -> Bool {
        switch Self.target(url, page: page) {
        case .stay: return false
        case .path(let path): open(path)
        case .outside: UIApplication.shared.open(url)
        }
        return true
    }

    static func target(_ href: URL, page: URL) -> Target {
        let ori = (href.scheme == page.scheme && href.host() == page.host()) || (href.scheme == "https" && ["ori.taylors.tech", "files.taylors.tech"].contains(href.host() ?? ""))
        guard ori else { return ["https", "http", "mailto", "tel"].contains(href.scheme ?? "") ? .outside : .stay }
        let path = href.path(percentEncoded: true)
        let raw = ["/api/fs/raw/", "/api/files/"].first { path.hasPrefix($0) }
        if path == page.path(percentEncoded: true) || path == "/api" || (path.hasPrefix("/api/") && raw == nil) { return .stay }
        let file = String(path.dropFirst(raw?.count ?? 0)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return .path(file.removingPercentEncoding ?? file)
    }
}

/// Answers a page's requests: files from the Tide replica, Ori's operations from the engine when Ori runs on this phone, and everything else from my-server's tailnet door, `ori.taylors.tech`, which routes it as it routes the web's (an app's own API at `/api/<app>/...`, Ori's operations the engine does not serve, files not on this phone, and link files, whose bytes are in Dropbox). So a page that is only its files, or reads only Ori, runs offline.
final class PageScheme: NSObject, WKURLSchemeHandler {
    static let scheme = "ori"
    static let door: String = TestMode.enabled
        ? (UserDefaults.standard.string(forKey: "oriURL") ?? TestMode.unreachableBase).replacingOccurrences(of: "/api", with: "")
        : "https://ori.taylors.tech"
    /// The client the engine records the page's writes under, so the Ori screens take them as another client's change.
    private static let client = "ori-ios-page-\(UIDeviceID.value)"

    private let engine: RustEngine?
    private let onUnreachable: @MainActor () -> Void
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(engine: RustEngine?, onUnreachable: @escaping @MainActor () -> Void) {
        self.engine = engine
        self.onUnreachable = onUnreachable
    }

    static func url(_ path: String) -> URL {
        let encoded = path.split(separator: "/").map { $0.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? String($0) }
        return URL(string: "\(scheme)://workspace/api/fs/raw/\(encoded.joined(separator: "/"))")!
    }

    @MainActor func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        let request = task.request
        running[id] = Task { @MainActor in
            let served = await serve(request)
            guard running.removeValue(forKey: id) != nil, let url = request.url else { return }
            if served.status >= 400 { Trace.shared.note("error", "web page asked for \(url.path) and got \(served.status)") }
            let headers = ["Content-Type": served.type, "Cache-Control": "no-cache"]
            task.didReceive(HTTPURLResponse(url: url, statusCode: served.status, httpVersion: "HTTP/1.1", headerFields: headers)!)
            task.didReceive(served.body)
            task.didFinish()
        }
    }

    @MainActor func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    struct Served {
        let status: Int
        let type: String
        let body: Data

        static func text(_ status: Int, _ text: String) -> Served { Served(status: status, type: "text/plain; charset=utf-8", body: Data(text.utf8)) }
    }

    @MainActor func serve(_ request: URLRequest) async -> Served {
        guard let url = request.url else { return .text(400, "No URL") }
        let full = url.path(percentEncoded: true)
        guard full.hasPrefix("/api/") else { return .text(404, "Not in Ori's API: \(full)") }
        let route = String(full.dropFirst("/api".count))
        let body = request.httpBody ?? request.httpBodyStream.map(Self.read) ?? Data()
        if route.hasPrefix("/fs/raw/"), let file = String(route.dropFirst("/fs/raw/".count)).removingPercentEncoding {
            let replica = Workspace.replicaRoot.appending(path: file)
            let link = file.hasSuffix(".uri") && url.query()?.split(separator: "&").contains("link") != true
            if !link, let bytes = try? Data(contentsOf: replica) {
                return Served(status: 200, type: UTType(filenameExtension: replica.pathExtension)?.preferredMIMEType ?? "application/octet-stream", body: bytes)
            }
        } else if let engine {
            do {
                if let answer = try await engine.route(route, body: body.isEmpty ? Data("{}".utf8) : body, client: Self.client) {
                    return Served(status: 200, type: "application/json", body: answer)
                }
            } catch {
                return Served(status: 400, type: "application/json", body: (try? JSONEncoder().encode(["error": error.localizedDescription])) ?? Data())
            }
        }
        return await forward(request, path: full, body: body)
    }

    @MainActor private func forward(_ request: URLRequest, path: String, body: Data) async -> Served {
        guard let url = URL(string: Self.door + path + (request.url?.query(percentEncoded: true).map { "?\($0)" } ?? "")) else { return .text(400, "Bad path: \(path)") }
        var outgoing = URLRequest(url: url, timeoutInterval: 30)
        outgoing.httpMethod = request.httpMethod ?? "GET"
        if !body.isEmpty { outgoing.httpBody = body }
        for (name, value) in request.allHTTPHeaderFields ?? [:] where ["content-type", "accept", "range"].contains(name.lowercased()) {
            outgoing.setValue(value, forHTTPHeaderField: name)
        }
        outgoing.setValue(Self.client, forHTTPHeaderField: "x-ori-client")
        do {
            let (data, response) = try await URLSession.shared.data(for: outgoing)
            let http = response as? HTTPURLResponse
            return Served(status: http?.statusCode ?? 502, type: http?.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream", body: data)
        } catch where error.isCancellation {
            return .text(499, "Cancelled")
        } catch {
            onUnreachable()
            return .text(502, "Could not reach my-server (\(Self.door)): \(error.localizedDescription)")
        }
    }

    private static func read(_ stream: InputStream) -> Data {
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        stream.open()
        defer { stream.close() }
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}
