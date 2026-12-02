import QuickLook
import SwiftUI
import WebKit

struct FileView: View {
    let url: URL
    @EnvironmentObject private var workspace: Workspace

    var body: some View {
        content
            .navigationTitle(url.lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private var content: some View {
        switch url.pathExtension.lowercased() {
        case "md", "markdown":
            WebView(load: { $0.loadHTMLString(Self.markdownPage((try? String(contentsOf: url, encoding: .utf8)) ?? ""), baseURL: nil) })
        case "html", "htm":
            WebView(load: { $0.loadFileURL(url, allowingReadAccessTo: workspace.root) })
        default:
            if let text = Self.text(url) {
                ScrollView([.vertical, .horizontal]) {
                    Text(text).font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding()
                }
            } else {
                QuickLookView(url: url)
            }
        }
    }

    private static func text(_ url: URL) -> String? {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size < 500_000, let data = try? Data(contentsOf: url), !data.contains(0) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func markdownPage(_ markdown: String) -> String {
        let literal = String(decoding: try! JSONEncoder().encode(markdown), as: UTF8.self)
        let marked = Bundle.main.url(forResource: "marked.umd", withExtension: "js").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        return """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
        :root { color-scheme: light dark; }
        body { font: -apple-system-body; margin: 16px; line-height: 1.5; overflow-wrap: anywhere; }
        pre, code { font-family: ui-monospace, monospace; font-size: 0.85em; }
        pre { background: rgba(127,127,127,0.12); padding: 10px; border-radius: 6px; overflow-x: auto; }
        pre.front { color: gray; }
        a { color: #007aff; }
        @media (prefers-color-scheme: dark) { a { color: #0a84ff; } }
        img { max-width: 100%; }
        table { border-collapse: collapse; } td, th { border: 1px solid rgba(127,127,127,0.4); padding: 4px 8px; }
        </style>
        <script>\(marked)</script></head><body><script>
        let text = \(literal);
        let front = text.match(/^---\\n([\\s\\S]*?)\\n---\\n?/);
        if (front) text = text.slice(front[0].length);
        if (front) { const pre = document.createElement("pre"); pre.className = "front"; pre.textContent = front[1]; document.body.append(pre); }
        document.body.insertAdjacentHTML("beforeend", marked.parse(text));
        </script></body></html>
        """
    }
}

struct WebView: UIViewRepresentable {
    let load: (WKWebView) -> Void

    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.isInspectable = true
        load(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

struct QuickLookView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: QLPreviewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
    }
}
