import LinkPresentation
import SwiftUI
import UniformTypeIdentifiers

/// PA-56: iOS adds links, text and files shared from other apps through the system share sheet, into a chosen folder; the web adds only from inside Ori (paste, drop, the file picker, `ori add`). Reason: only a native app can appear in the phone's share sheet.
///
/// Ori in the share sheet: saves a shared link, text or files to a folder by queueing them in the App Group (`ShareInbox`), which the app applies through its engine. Nothing here opens the engine or the replica, so it stays within an extension's memory and time.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let model = ShareModel(context: extensionContext) { [weak self] url in self?.openApp(url) }
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await model.load() }
    }

    /// An extension has no `open`; the host's `UIApplication` up the responder chain takes it through the runtime.
    private func openApp(_ url: URL) {
        typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: selector), current is UIApplication {
                unsafeBitCast(current.method(for: selector), to: Open.self)(current, selector, url as NSURL, NSDictionary(), nil)
                return
            }
            responder = current.next
        }
    }
}

@MainActor
final class ShareModel: ObservableObject {
    enum Phase { case loading, editing, saved, failed(String) }

    @Published var phase = Phase.loading
    @Published var kind = ShareInbox.Entry.Kind.text
    @Published var url: String?
    @Published var text = ""
    @Published var files: [String] = []
    @Published var title = ""
    @Published var note = ""
    @Published var parent: String
    private var page = ShareInbox.Page()
    let targets = ShareInbox.targets()

    private let context: NSExtensionContext?
    private let openApp: (URL) -> Void
    private let id = UUID().uuidString
    private var folder: URL?

    init(context: NSExtensionContext?, openApp: @escaping (URL) -> Void) {
        self.context = context
        self.openApp = openApp
        parent = targets?.notes ?? ""
    }

    func load() async {
        do {
            folder = try ShareInbox.begin(id)
        } catch {
            phase = .failed("Ori could not open its shared folder.")
            return
        }
        let items = context?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        for item in items {
            for provider in item.attachments ?? [] { await take(provider) }
        }
        if url != nil {
            kind = .link
            let given = items.compactMap { $0.attributedContentText?.string ?? $0.attributedTitle?.string }.first { !$0.isEmpty && $0 != url }
            title = given ?? page.title ?? (text.isEmpty || text == url ? "" : text)
            if page.title == nil, let given = items.compactMap({ $0.attributedTitle?.string }).first(where: { !$0.isEmpty && $0 != url }) { page.title = given }
            if page.title == nil, let url { Task { await fetchTitle(url) } }
        } else if !files.isEmpty {
            kind = .files
            if files.count == 1 { title = (files[0] as NSString).deletingPathExtension }
        } else if let link = Self.webURL(text) {
            kind = .link
            url = link.absoluteString
            text = ""
            Task { await fetchTitle(link.absoluteString) }
        } else {
            kind = .text
        }
        phase = url == nil && files.isEmpty && text.isEmpty ? .failed("There is nothing here Ori can save.") : .editing
    }

    private func take(_ provider: NSItemProvider) async {
        if provider.hasItemConformingToTypeIdentifier(UTType.propertyList.identifier) {
            takePage(try? await provider.loadItem(forTypeIdentifier: UTType.propertyList.identifier))
        } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            await copyFile(provider, type: UTType.data.identifier)
        } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            guard let shared = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL else { return }
            if shared.isFileURL { await copyFile(provider, type: UTType.data.identifier) } else if url == nil { url = shared.absoluteString }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let shared = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { text = text.isEmpty ? shared : text + "\n\n" + shared }
        } else if let type = provider.registeredTypeIdentifiers.first {
            await copyFile(provider, type: type)
        }
    }

    /// What `GetPage.js` returned from the page Safari shares.
    private func takePage(_ value: NSSecureCoding?) {
        var plist = value as? [String: Any]
        if plist == nil, let data = value as? Data { plist = (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] }
        guard let results = plist?[NSExtensionJavaScriptPreprocessingResultsKey] as? [String: Any] else { return }
        func field(_ key: String) -> String? {
            let value = (results[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return value?.isEmpty == false ? value : nil
        }
        if url == nil, let shared = field("url"), Self.webURL(shared) != nil { url = shared }
        // A page's whole text selected would outgrow what Ori reads of a link file, so a selection keeps its first 10,000 characters.
        page = ShareInbox.Page(title: field("title"), description: field("description"), selection: field("selection").map { String($0.prefix(10_000)) }, canonical: field("canonical"), author: field("author"), published: field("published"), image: field("image"))
    }

    /// The system hands a file only for the length of the callback, so it is copied into the entry's folder at once.
    private func copyFile(_ provider: NSItemProvider, type: String) async {
        guard let folder else { return }
        let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .data) == true && UTType($0) != .fileURL } ?? type
        let name: String? = await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type) { file, _ in
                guard let file else { return done.resume(returning: nil) }
                let ext = file.pathExtension.isEmpty ? UTType(type)?.preferredFilenameExtension ?? "" : file.pathExtension
                var base = provider.suggestedName.map { ($0 as NSString).deletingPathExtension } ?? file.deletingPathExtension().lastPathComponent
                base = base.replacingOccurrences(of: "/", with: "-")
                var name = ext.isEmpty ? base : "\(base).\(ext)"
                var n = 2
                while FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path) {
                    name = ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)"
                    n += 1
                }
                let copied = (try? FileManager.default.copyItem(at: file, to: folder.appendingPathComponent(name))) != nil
                done.resume(returning: copied ? name : nil)
            }
        }
        if let name { files.append(name) }
    }

    private func fetchTitle(_ link: String) async {
        guard let parsed = URL(string: link) else { return }
        let provider = LPMetadataProvider()
        provider.timeout = 4
        guard let found = try? await provider.startFetchingMetadata(for: parsed).title else { return }
        if page.title == nil { page.title = found }
        if title.isEmpty { title = found }
    }

    private static func webURL(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.contains(where: \.isWhitespace), let url = URL(string: trimmed), ["http", "https"].contains(url.scheme?.lowercased()) else { return nil }
        return url
    }

    func save() {
        guard let folder else { return }
        let entry = ShareInbox.Entry(id: id, created: Date(), parent: parent, kind: kind, url: url, title: title, text: kind == .text ? text : nil, note: note, files: files, page: kind == .link ? page : nil)
        do {
            try ShareInbox.commit(entry, in: folder)
            ShareInbox.used(parent)
            phase = .saved
        } catch {
            phase = .failed("Ori could not save this: \(error.localizedDescription)")
        }
    }

    func cancel() {
        if let folder { try? FileManager.default.removeItem(at: folder) }
        context?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    func done() {
        context?.completeRequest(returningItems: nil)
    }

    func openInOri() {
        var link = URLComponents(string: "ori://share")!
        link.queryItems = [URLQueryItem(name: "open", value: parent)]
        openApp(link.url!)
        done()
    }

    static func label(_ path: String) -> String {
        path.isEmpty ? "Workspace root" : path.split(separator: "/").last.map(String.init) ?? path
    }
}

struct ShareView: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Save to Ori")
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ProgressView()
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: model.cancel) } }
        case .failed(let message):
            ContentUnavailableView(message, systemImage: "exclamationmark.triangle")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", action: model.cancel) } }
        case .saved:
            saved
        case .editing:
            form
        }
    }

    private var form: some View {
        Form {
            Section {
                switch model.kind {
                case .link:
                    Label(model.url ?? "", systemImage: "link").lineLimit(2).foregroundStyle(.secondary)
                case .text:
                    TextField("Text", text: $model.text, axis: .vertical).lineLimit(3...10)
                case .files:
                    ForEach(model.files, id: \.self) { Label($0, systemImage: "doc").lineLimit(1) }
                }
                if model.kind != .files || model.files.count == 1 {
                    TextField("Title (optional)", text: $model.title)
                }
                TextField("Note (optional)", text: $model.note, axis: .vertical).lineLimit(1...5)
            }
            Section {
                NavigationLink {
                    FolderPicker(model: model)
                } label: {
                    LabeledContent("Folder") { Text(ShareModel.label(model.parent)) }
                }
            } footer: {
                if model.targets == nil { Text("Open Ori once so it can list your folders here.") }
            }
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: model.cancel) }
            ToolbarItem(placement: .confirmationAction) { Button("Save", action: model.save).bold() }
        }
    }

    private var saved: some View {
        VStack(spacing: 16) {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 56)).foregroundStyle(.green)
            Text("Saved to \(ShareModel.label(model.parent))").font(.headline)
            Text(model.kind == .files ? "Ori adds it the next time it opens or refreshes in the background. Photos and other files are added through my-pc." : "Ori adds it the next time it opens or refreshes in the background.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button("Open in Ori", action: model.openInOri).buttonStyle(.borderedProminent)
            Button("Done", action: model.done)
        }
        .padding()
        .navigationBarBackButtonHidden()
    }
}

/// The notes and default destinations, recent and favourite folders, and every folder by search, from what the app last wrote to `targets.json`.
struct FolderPicker: View {
    @ObservedObject var model: ShareModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let targets = model.targets
        List {
            if query.isEmpty {
                Section("Destinations") {
                    row(targets?.notes ?? "", label: "Notes")
                    if let other = targets?.defaultParent, other != targets?.notes { row(other, label: "Default") }
                }
                if let recents = targets?.recents, !recents.isEmpty { Section("Recent") { ForEach(merged(recents), id: \.self) { row($0) } } }
                if let favourites = targets?.favourites, !favourites.isEmpty { Section("Favourites") { ForEach(favourites, id: \.self) { row($0) } } }
            } else {
                Section("Folders") { ForEach(matches(targets?.folders ?? []), id: \.self) { row($0) } }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search folders")
        .navigationTitle("Folder")
    }

    /// Recents this extension saved to since the app last wrote the targets come first.
    private func merged(_ recents: [String]) -> [String] {
        var seen = Set<String>()
        return (ShareInbox.recents + recents).filter { seen.insert($0).inserted }.prefix(8).map { $0 }
    }

    private func matches(_ folders: [String]) -> [String] {
        let words = query.lowercased().split(separator: " ")
        return Array(folders.filter { path in words.allSatisfy { path.lowercased().contains($0) } }.sorted { $0.count < $1.count }.prefix(100))
    }

    private func row(_ path: String, label: String? = nil) -> some View {
        Button {
            model.parent = path
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading) {
                    Text(label ?? ShareModel.label(path)).foregroundStyle(.primary)
                    if !path.isEmpty, label != nil || path.contains("/") { Text(path).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer()
                if path == model.parent { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
        }
    }
}
