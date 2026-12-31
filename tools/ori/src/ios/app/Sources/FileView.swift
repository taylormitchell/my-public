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
            WebView(content: .markdown((try? String(contentsOf: url, encoding: .utf8)) ?? ""))
        case "html", "htm":
            WebView(content: .file(url, within: workspace.root))
        default:
            if let text = Self.text(url) {
                ScrollView([.vertical, .horizontal]) {
                    Text(text).font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding()
                }
            } else {
                // PA-58: iOS shows media files (pictures, PDFs, audio, video, fonts) in Quick Look and edits source in its plain text editor; the web edits source in a code editor. Reason: each platform has its own native file preview and editor.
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
        .table { overflow-x: auto; margin: 1em 0; }
        table { border-collapse: collapse; overflow-wrap: normal; } td, th { border: 1px solid rgba(127,127,127,0.4); padding: 4px 8px; }
        th { background: rgba(127,127,127,0.16); white-space: nowrap; } tbody tr:nth-child(even) { background: rgba(127,127,127,0.07); }
        </style>
        <script>\(marked)</script></head><body><script>
        const text = \(literal);
        const blocks = \(MarkdownBody.blocksJSON(markdown));
        const front = text.match(/^---\\n([\\s\\S]*?)\\n---\\n?/);
        if (front && blocks[0] && !blocks[0].header.length) blocks[0].text = blocks[0].text.replace(front[0], "");
        if (front) { const pre = document.createElement("pre"); pre.className = "front"; pre.textContent = front[1]; document.body.append(pre); }
        const cell = (tag, block, text, i) => `<${tag}${block.align[i] ? ` style="text-align:${block.align[i]}"` : ""}>${marked.parseInline(text)}</${tag}>`;
        const table = (block) => `<div class="table"><table><thead><tr>${block.header.map((text, i) => cell("th", block, text, i)).join("")}</tr></thead><tbody>${block.rows.map((row) => `<tr>${row.map((text, i) => cell("td", block, text, i)).join("")}</tr>`).join("")}</tbody></table></div>`;
        // Tables are the Rust core's (`markdownBlocks`), so the phone finds the tables every client finds.
        document.body.insertAdjacentHTML("beforeend", blocks.map((block) => block.header.length ? table(block) : marked.parse(block.text)).join(""));
        </script></body></html>
        """
    }
}

/// Shows its content, and new content in its place at the same scroll position.
struct WebView: UIViewRepresentable {
    enum Content: Equatable {
        case markdown(String)
        case file(URL, within: URL)
    }

    let content: Content

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.isInspectable = true
        view.navigationDelegate = context.coordinator
        context.coordinator.show(content, in: view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) { context.coordinator.show(content, in: view) }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        private var shown: Content?
        private var offset: CGPoint?

        func show(_ content: Content, in view: WKWebView) {
            guard content != shown else { return }
            if shown != nil, offset == nil { offset = view.scrollView.contentOffset }
            shown = content
            switch content {
            case .markdown(let text): view.loadHTMLString(FileView.markdownPage(text), baseURL: nil)
            case .file(let url, let root): view.loadFileURL(url, allowingReadAccessTo: root)
            }
        }

        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            guard let offset else { return }
            self.offset = nil
            // The page is as tall as its new text only after layout.
            view.evaluateJavaScript("scrollTo(0, \(offset.y + view.scrollView.adjustedContentInset.top))")
        }
    }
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
