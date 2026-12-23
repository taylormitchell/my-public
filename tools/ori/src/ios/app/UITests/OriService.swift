import Foundation

/// The test host that `bun run ios:test` starts for each suite (`src/ios/test/host.ts`): Ori over the folder of a scratch workspace that the app syncs with through a folder store, so what a test makes there reaches the app as another device's change does. It is also the app's stand-in for my-pc.
enum OriService {
    private static let environment = ProcessInfo.processInfo.environment

    /// Every launch runs in test mode on the suite's scratch workspace and starts in the Document layout with the lift off (`RowLift.enabled`; a later `-oriLift YES` turns it on) and never asks for notification permission (`ReminderNotifications.askPermission`), and `TEST_RUNNER_ORI_BACKEND=rust` runs a suite on the Rust engine (`local` and `remote` likewise). `TEST_RUNNER_ORI_TELEMETRY_URL` names a server for the app's telemetry, which test mode otherwise does not send.
    static let launchArguments: [String] = {
        guard let directory = environment["ORI_TEST_DIR"], let helper = environment["ORI_HELPER_URL"] else {
            fatalError("These suites run through `bun run ios:test`, which makes the scratch workspace and the test host")
        }
        return ["-oriTestWorkspace", directory, "-oriURL", "\(helper)/api", "-ori:layout", "document", "-oriLift", "NO", "-oriNotifications", "NO"]
            + (environment["ORI_BACKEND"].map { ["-oriBackend", $0] } ?? [])
            + (environment["ORI_TELEMETRY_URL"].map { ["-oriTelemetryURL", $0] } ?? [])
    }()

    /// The app's copy of the workspace on the simulator.
    static var replica: URL { URL(fileURLWithPath: environment["ORI_TEST_DIR"]!).appendingPathComponent("app/my", isDirectory: true) }

    private static func send(_ path: String, _ body: [String: Any]) -> (status: Int, json: [String: Any]) {
        var request = URLRequest(url: URL(string: "\(environment["ORI_HELPER_URL"]!)\(path)")!)
        request.httpMethod = "POST"
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue("ori-ios-uitest", forHTTPHeaderField: "x-ori-client")
        let done = DispatchSemaphore(value: 0)
        var result: (status: Int, json: [String: Any]) = (0, [:])
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            result = ((response as? HTTPURLResponse)?.statusCode ?? 0, json ?? [:])
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 30)
        return result
    }

    /// Another device's change: the operation runs on the host's folder, then the host publishes it to the store for the app to pull.
    @discardableResult
    static func post(_ operation: String, _ body: [String: Any]) -> (status: Int, json: [String: Any]) {
        let result = send("/api\(operation)", body)
        send("/host/sync", [:])
        return result
    }
}
