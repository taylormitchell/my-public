import Foundation

struct Config: Codable {
    var leftApps = ["OpenCode"]
    var leftFraction = 0.25
    var floatApps = ["Simulator", "Voice Memos", "System Settings"]
    var floatBundleIds = ["com.google.chrome.for.testing"]

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let defaults = Config()
        leftApps = try container.decodeIfPresent([String].self, forKey: .leftApps) ?? defaults.leftApps
        leftFraction = try container.decodeIfPresent(Double.self, forKey: .leftFraction) ?? defaults.leftFraction
        floatApps = try container.decodeIfPresent([String].self, forKey: .floatApps) ?? defaults.floatApps
        floatBundleIds = try container.decodeIfPresent([String].self, forKey: .floatBundleIds) ?? defaults.floatBundleIds
    }

    static let url = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("my/tools/panes/config.json")

    static func load() -> Config {
        guard let data = try? Data(contentsOf: url), let config = try? JSONDecoder().decode(Config.self, from: data) else {
            return Config()
        }
        return config
    }

    func floats(app: String, bundleId: String) -> Bool {
        floatApps.contains(app) || floatBundleIds.contains(bundleId)
    }

    func isLeft(app: String) -> Bool {
        leftApps.contains { $0.caseInsensitiveCompare(app) == .orderedSame }
    }
}

enum StateStore {
    static let url: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Panes")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("state.json")
    }()

    static func load<T: Decodable>(_ type: T.Type) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    static func save<T: Encodable>(_ value: T) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: url, options: .atomic)
    }
}
