import Foundation

/// The only thing the client needs from the service: send an operation's JSON body, get its JSON answer. `operation` is the OpenAPI path, such as "/list". An in-process Ori can implement this in place of HTTP.
protocol OriTransport: Sendable {
    /// A short name for the machine the workspace lives on, shown under the workspace root.
    var host: String { get }
    func get(_ operation: String) async throws -> Data
    func call(_ operation: String, body: Data) async throws -> Data
}

/// `status` is the service's HTTP status when it answered and refused, nil when it could not be reached.
struct OriError: LocalizedError {
    let message: String
    var status: Int? = nil
    var errorDescription: String? { message }
}

struct HTTPTransport: OriTransport {
    static let defaultBase = TestMode.enabled ? TestMode.unreachableBase : "https://my-pc.tailc0f1bc.ts.net:8443/api"

    let base: URL
    let timeout: TimeInterval
    let clientId = "ori-ios-\(UIDeviceID.value)"

    init(base: String = UserDefaults.standard.string(forKey: "oriURL") ?? defaultBase, timeout: TimeInterval = 20) {
        self.base = URL(string: base)!
        self.timeout = timeout
    }

    var host: String { base.host()?.split(separator: ".").first.map(String.init) ?? "" }

    func get(_ operation: String) async throws -> Data {
        try await send(operation, method: "GET", body: nil)
    }

    func call(_ operation: String, body: Data) async throws -> Data {
        try await send(operation, method: "POST", body: body)
    }

    private func send(_ operation: String, method: String, body: Data?) async throws -> Data {
        var request = URLRequest(url: URL(string: base.absoluteString + operation)!, timeoutInterval: timeout)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(clientId, forHTTPHeaderField: "x-ori-client")
        let work = Trace.shared.begin("net", Trace.subject(operation, body ?? Data()), step: "asking \(host)")
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await URLSession.shared.data(for: request) } catch {
            // A page that closed asks for nothing more; that is no failure.
            Trace.shared.end(work, error.isCancellation ? "cancelled" : "", failure: error.isCancellation ? nil : "\(host): \(error.localizedDescription)")
            throw error
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        Trace.shared.end(work, "\(Trace.size(data.count)) from \(host)", failure: (200..<300).contains(status) ? nil : "\(host) answered \(status)")
        guard (200..<300).contains(status) else {
            let reason = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw OriError(message: reason ?? "\(operation) failed (\(status))", status: status)
        }
        return data
    }
}

enum UIDeviceID {
    static let value: String = {
        let key = "oriClientId"
        if let id = UserDefaults.standard.string(forKey: key) { return id }
        let id = UUID().uuidString.prefix(8).lowercased()
        UserDefaults.standard.set(String(id), forKey: key)
        return String(id)
    }()
}
