import Foundation

struct ScriptCommand {
    let name: String
    let input: String?
    let description: String?
    let file: String
}

final class Commands {
    static let directory = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("my/tools/panes/commands")
    private static let bun = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".bun/bin/bun")
    private static let logURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Panes/commands.log")

    var beforeRun: () -> Void = {}

    func list() -> [ScriptCommand] {
        let files = (try? FileManager.default.contentsOfDirectory(at: Self.directory, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "ts" }.sorted { $0.path < $1.path }.compactMap(Self.parse)
    }

    func command(named name: String) -> ScriptCommand? {
        list().first { $0.name.lowercased() == name.lowercased() }
    }

    private static func parse(_ file: URL) -> ScriptCommand? {
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        var fields: [String: String] = [:]
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            guard line.hasPrefix("//") else { break }
            let body = line.dropFirst(2).trimmingCharacters(in: .whitespaces)
            guard body.hasPrefix("@") else { continue }
            let parts = body.dropFirst().split(separator: " ", maxSplits: 1).map(String.init)
            if let key = parts.first { fields[key] = parts.dropFirst().first?.trimmingCharacters(in: .whitespaces) ?? "" }
        }
        guard let name = fields["name"], !name.isEmpty else { return nil }
        return ScriptCommand(name: name, input: fields["input"], description: fields["description"], file: file.path)
    }

    func run(_ command: ScriptCommand, input: String?) {
        beforeRun()
        Log.write("command", ["name": command.name, "input": input ?? ""])
        let manager = FileManager.default
        try? manager.createDirectory(at: Self.logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !manager.fileExists(atPath: Self.logURL.path) { manager.createFile(atPath: Self.logURL.path, contents: nil) }
        let log = try? FileHandle(forWritingTo: Self.logURL)
        _ = try? log?.seekToEnd()
        func note(_ text: String) { try? log?.write(contentsOf: Data("[\(ISO8601DateFormatter().string(from: Date()))] \(command.name): \(text)\n".utf8)) }
        let process = Process()
        process.executableURL = Self.bun
        process.arguments = [command.file] + (input.map { [$0] } ?? [])
        process.currentDirectoryURL = Self.directory.deletingLastPathComponent()
        process.standardInput = FileHandle.nullDevice
        if let log {
            process.standardOutput = log
            process.standardError = log
        }
        process.terminationHandler = { finished in
            note("exit \(finished.terminationStatus)")
            try? log?.close()
            if finished.terminationStatus != 0 { Self.notify("Command failed: \(command.name)") }
        }
        note("start")
        do {
            try process.run()
        } catch {
            note("could not start: \(error.localizedDescription)")
            try? log?.close()
            Self.notify("Command failed: \(command.name)")
        }
    }

    private static func notify(_ message: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        process.arguments = ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title \"Panes\"", "-e", "end run", message]
        try? process.run()
    }
}
