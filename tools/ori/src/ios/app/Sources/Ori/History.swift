import SwiftUI

/// This launch's undo history (UND-01): the service records a step for each change this client makes and hands it out as a receipt; Undo and Redo walk the receipts through `/history/undo` and `/history/redo`. After each change the app asks `/history/latest` for the new step (`HistoryTransport`); before an Undo it asks again, since the Rust engine answers the top of its own stack there and one call (Complete on a selection) can record several steps. my-pc's server keeps a history per client once `/history/open` is asked, and answers the last change.
@MainActor
final class OriHistory: ObservableObject {
    struct Receipt: Decodable, Equatable {
        let id: String
        let label: String
    }

    private struct Latest: Decodable { let receipt: Receipt? }
    private struct Conflict: Decodable { let effect: String; let reason: String }
    private struct Result: Decodable {
        let conflicts: [Conflict]
        let residualEffects: [String]
        let retryable: Bool
        let error: String?
        let nextReceipt: Receipt?
    }
    private struct ReceiptRequest: Encodable { let receiptId: String }
    private struct ReleaseRequest: Encodable { let receiptIds: [String] }

    @Published private(set) var undoSteps: [Receipt] = []
    @Published private(set) var redoSteps: [Receipt] = []
    private var seen: Set<String> = []
    private var opened = false
    private var queue: Task<Void, Never>?

    /// The service without the change hook, set by the store.
    var transport: OriTransport?
    /// What runs after Undo or Redo changed something: the store's refresh.
    var reload: () async -> Void = {}

    var undoLabel: String? { undoSteps.last.map { "Undo \($0.label)" } }
    var redoLabel: String? { redoSteps.last.map { "Redo \($0.label)" } }

    /// Runs history work one at a time and in the order asked, as the web does.
    private func serial(_ work: @escaping @MainActor () async -> Void) async {
        let previous = queue
        let task = Task { @MainActor in
            await previous?.value
            await work()
        }
        queue = task
        await task.value
    }

    private func call(_ operation: String, _ body: some Encodable) async throws -> Data {
        guard let transport else { throw OriError(message: "Undo history is not available") }
        return try await transport.call(operation, body: JSONEncoder().encode(body))
    }

    func open() async {
        await serial { await self.openIfNeeded() }
    }

    private func openIfNeeded() async {
        guard !opened else { return }
        let work = Trace.shared.begin("work", "history open")
        defer { Trace.shared.end(work) }
        opened = (try? await call("/history/open", [String: String]())) != nil
    }

    /// A change was made: keep its step, which ends what Redo could reapply.
    func changed() async {
        await serial { await self.catchUp() }
    }

    private func catchUp() async {
        await openIfNeeded()
        guard opened, let data = try? await call("/history/latest", [String: String]()),
              let receipt = try? JSONDecoder().decode(Latest.self, from: data).receipt,
              seen.insert(receipt.id).inserted else { return }
        undoSteps.append(receipt)
        if !redoSteps.isEmpty {
            let dropped = redoSteps.map(\.id)
            redoSteps = []
            _ = try? await call("/history/release", ReleaseRequest(receiptIds: dropped))
        }
    }

    func undo() async { await serial { await self.walk(undo: true) } }
    func redo() async { await serial { await self.walk(undo: false) } }

    private func walk(undo: Bool) async {
        if undo { await catchUp() }
        guard let step = (undo ? undoSteps : redoSteps).last else {
            Notices.shared.show(undo ? "Nothing to undo" : "Nothing to redo")
            return
        }
        let verb = undo ? "Undid" : "Redid"
        do {
            let result = try JSONDecoder().decode(Result.self, from: try await call(undo ? "/history/undo" : "/history/redo", ReceiptRequest(receiptId: step.id)))
            if result.retryable {
                Notices.shared.show(result.error ?? "\(undo ? "Undo" : "Redo") of \(step.label) can be retried")
                return
            }
            pop(step, undo: undo)
            if let next = result.nextReceipt {
                seen.insert(next.id)
                if undo { redoSteps.append(next) } else { undoSteps.append(next) }
            }
            _ = try? await call("/history/release", ReleaseRequest(receiptIds: [step.id]))
            let message = ([
                "\(verb) \(step.label)",
            ] + result.conflicts.map { "\($0.effect): \($0.reason)" } + result.residualEffects + [result.error].compactMap { $0 }).joined(separator: "; ")
            await reload()
            if result.nextReceipt != nil {
                Notices.shared.show(message, action: undo ? "Redo" : "Undo") {
                    if undo { await self.redo() } else { await self.undo() }
                }
            } else {
                Notices.shared.show(message)
            }
        } catch let failure as OriError where failure.status != nil {
            // A step the service no longer has, or none of whose parts can apply, leaves the history (UND-07).
            pop(step, undo: undo)
            Notices.shared.show("Could not \(undo ? "undo" : "redo") \(step.label): \(failure.message)")
        } catch where !error.isCancellation {
            Notices.shared.show("Could not \(undo ? "undo" : "redo") \(step.label): \(error.localizedDescription)")
        } catch {}
    }

    private func pop(_ step: Receipt, undo: Bool) {
        if undo { undoSteps.removeAll { $0 == step } } else { redoSteps.removeAll { $0 == step } }
    }
}

/// The service, telling the history after each call that may have changed something. Reads and the history's own calls are left out.
struct HistoryTransport: OriTransport {
    let inner: OriTransport
    let history: OriHistory

    private static let reads: Set<String> = [
        "/list", "/get", "/search", "/query/evaluate", "/query/get", "/todo/statuses", "/config", "/view-state", "/view-state/update", "/opened",
        "/changes/poll", "/trash/list", "/trash/preview", "/fs/read", "/todo/get", "/comments/list", "/comments/get", "/facets", "/live",
        "/document/read", "/index/status", "/index/refresh", "/index/rebuild",
    ]

    var host: String { inner.host }

    func get(_ operation: String) async throws -> Data { try await inner.get(operation) }

    /// `-oriWriteDelay <seconds>` holds every write that long before it is sent, to see what reloads during a slow write do.
    private static let writeDelay = UserDefaults.standard.double(forKey: "oriWriteDelay")
    /// `-oriHold <operation>` never sends that operation, so a parity story can end while its write is in flight.
    private static let hold = UserDefaults.standard.string(forKey: "oriHold")

    func call(_ operation: String, body: Data) async throws -> Data {
        let writes = !Self.reads.contains(operation) && !["/history/", "/telemetry/", "/database/", "/plugins/", "/link/"].contains(where: operation.hasPrefix)
        if writes, Self.writeDelay > 0 { try await Task.sleep(for: .seconds(Self.writeDelay)) }
        if operation == Self.hold { try await Task.sleep(for: .seconds(86_400)) }
        let answer = try await inner.call(operation, body: body)
        if writes { await history.changed() }
        return answer
    }
}

extension UIWindow {
    /// Shake to undo (iOS's gesture): Ori's history answers it, except while a text field is being edited, where the shake is the system's text undo (UND-09).
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        guard motion == .motionShake, !UIResponder.editingText else { return super.motionEnded(motion, with: event) }
        NotificationCenter.default.post(name: .oriShake, object: nil)
    }
}

extension UIResponder {
    private static weak var found: UIResponder?

    @objc private func oriFindFirstResponder(_ sender: Any?) { UIResponder.found = self }

    /// Whether the first responder is a text field or view.
    static var editingText: Bool {
        found = nil
        UIApplication.shared.sendAction(#selector(oriFindFirstResponder), to: nil, from: nil, for: nil)
        return found is UITextInput
    }
}

extension Notification.Name {
    static let oriShake = Notification.Name("oriShake")
}

/// The alert a shake opens, as the system's: Undo with the step's name, Redo beside it when there is one.
struct ShakeToUndo: ViewModifier {
    @EnvironmentObject private var history: OriHistory
    @EnvironmentObject private var presenter: OriPresenter
    @State private var asking = false

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .oriShake)) { _ in
                // A form or chooser that is open keeps the history unavailable until it closes (UND-09).
                guard presenter.sheet == nil else { return }
                Task {
                    await history.changed()
                    asking = history.undoLabel != nil || history.redoLabel != nil
                }
            }
            .alert(history.undoLabel ?? history.redoLabel ?? "", isPresented: $asking) {
                Button("Cancel", role: .cancel) {}
                if let redo = history.redoLabel, history.undoLabel != nil {
                    Button(redo) { Task { await history.redo() } }
                }
                if history.undoLabel != nil {
                    Button("Undo") { Task { await history.undo() } }
                } else {
                    Button("Redo") { Task { await history.redo() } }
                }
            }
    }
}

/// Undo and Redo for a `···` menu, each named for its step and unavailable when nothing remains.
struct HistoryMenuItems: View {
    @EnvironmentObject private var history: OriHistory

    var body: some View { HistoryButtons(history: history, undo: history.undoSteps.last?.label, redo: history.redoSteps.last?.label) }
}

/// `HistoryMenuItems` drawn from the steps' names alone, for a `SteadyMenu`.
struct HistoryButtons: View {
    let history: OriHistory
    let undo: String?
    let redo: String?

    var body: some View {
        Section {
            Button { run("history.undo") } label: {
                Label("Undo", systemImage: "arrow.uturn.backward")
                Text(undo ?? "Nothing to undo")
            }
            .disabled(undo == nil)
            Button { run("history.redo") } label: {
                Label("Redo", systemImage: "arrow.uturn.forward")
                Text(redo ?? "Nothing to redo")
            }
            .disabled(redo == nil)
        }
    }

    private func run(_ id: String) {
        Task { id == "history.undo" ? await history.undo() : await history.redo() }
    }
}
