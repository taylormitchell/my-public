import MetricKit

/// Sends what iOS itself recorded of a crash or a freeze, with its call stacks, to telemetry on the launch after it, and once a day how often and why iOS ended the app.
final class Crashes: NSObject, MXMetricManagerSubscriber {
    static let shared = Crashes()

    func start() { MXMetricManager.shared.add(self) }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                let kind = [crash.exceptionType.map { "exception \($0)" }, crash.signal.map { "signal \($0)" }].compactMap { $0 }.joined(separator: ", ")
                send("crash", kind, level: "error", crash, payload)
            }
            for hang in payload.hangDiagnostics ?? [] { send("freeze", hang.hangDuration.formatted(), level: "warn", hang, payload) }
            for cpu in payload.cpuExceptionDiagnostics ?? [] { send("too much processor use", cpu.totalCPUTime.formatted(), level: "warn", cpu, payload) }
        }
    }

    func didReceive(_ payloads: [MXMetricPayload]) {
        for payload in payloads {
            guard let exits = payload.applicationExitMetrics, let counts = try? JSONSerialization.jsonObject(with: exits.jsonRepresentation()) else { continue }
            Telemetry.shared.log("iOS exit counts", context: ["exits": counts, "from": payload.timeStampBegin.ISO8601Format(), "to": payload.timeStampEnd.ISO8601Format()])
        }
    }

    private func send(_ what: String, _ detail: String, level: String, _ diagnostic: MXDiagnostic, _ payload: MXDiagnosticPayload) {
        Telemetry.shared.log("iOS recorded a \(what)", level: level, context: [
            "detail": detail,
            "build": diagnostic.metaData.applicationBuildVersion,
            "between": "\(payload.timeStampBegin.ISO8601Format()) and \(payload.timeStampEnd.ISO8601Format())",
            "diagnostic": (try? JSONSerialization.jsonObject(with: diagnostic.jsonRepresentation())) ?? [:],
        ])
    }
}
