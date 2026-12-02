import Foundation
import PanesCore

private struct SplitBody: Decodable {
    let axis: Axis
}

private struct AssignBody: Decodable {
    let windows: [WindowID]
}

private struct UnassignBody: Decodable {
    let windows: [WindowID]?
    let all: Bool?
}

private struct FractionsBody: Decodable {
    let path: [Int]
    let fractions: [Double]
}

private struct LayoutBody: Decodable {
    let root: NodeSpec
    let workspace: WorkspaceID?
}

private struct CreateWorkspaceBody: Decodable {
    let name: String
    let root: NodeSpec?
}

private struct UpdateWorkspaceBody: Decodable {
    let name: String?
    let index: Int?
}

private struct RunCommandBody: Decodable {
    let name: String
    let input: String?
}

struct API {
    let wm: WindowManager
    let registry: ActionRegistry
    let commands: Commands

    func handle(_ request: HTTPRequest) -> HTTPResponse {
        if request.headers["origin"] != nil { return failure(403, "Cross-origin requests are not allowed") }
        if request.method != "GET" {
            Log.write("api", ["method": request.method, "path": request.path, "body": String(decoding: request.body.prefix(300), as: UTF8.self)])
        }
        let parts = request.path.split(separator: "/").map(String.init)
        let id = parts.count > 1 ? Int(parts[1]) : nil
        switch (request.method, parts.first ?? "", parts.count) {
        case ("GET", "openapi.json", 1):
            return openAPI()
        case ("GET", "state", 1):
            wm.refresh()
            return state()
        case ("GET", "actions", 1):
            return actions()
        case ("POST", "actions", 2):
            guard let action = registry.action(named: parts[1]) else { return failure(404, "Unknown action \(parts[1])") }
            action.run()
            return state()
        case ("GET", "commands", 1):
            return commandList()
        case ("POST", "commands", 2) where parts[1] == "run":
            guard let body = decode(RunCommandBody.self, request) else { return failure(400, "Body must be {\"name\": string, \"input\"?: string}") }
            guard let command = commands.command(named: body.name) else { return failure(404, "Unknown command \(body.name)") }
            commands.run(command, input: body.input)
            return HTTPResponse(status: 200, body: (try? JSONSerialization.data(withJSONObject: ["started": command.name])) ?? Data())
        case ("POST", "panes", 3) where parts[2] == "split":
            guard let id else { return failure(404, "Unknown pane \(parts[1])") }
            guard let body = decode(SplitBody.self, request) else { return failure(400, "Body must be {\"axis\": \"horizontal\" | \"vertical\"}") }
            var created: PaneID?
            let error = apply { created = try $0.split(pane: id, axis: body.axis); return nil }
            return respond(error, newPane: created)
        case ("DELETE", "panes", 2):
            guard let id else { return failure(404, "Unknown pane \(parts[1])") }
            return change { try $0.remove(pane: id); return nil }
        case ("POST", "panes", 3) where parts[2] == "windows":
            guard let id else { return failure(404, "Unknown pane \(parts[1])") }
            guard let body = decode(AssignBody.self, request) else { return failure(400, "Body must be {\"windows\": [integer]}") }
            return change { try $0.assign(windows: body.windows, to: id); return nil }
        case ("POST", "unassign", 1):
            guard let body = decode(UnassignBody.self, request), body.all == true || body.windows != nil else {
                return failure(400, "Body must be {\"windows\": [integer]} or {\"all\": true}")
            }
            return change { model in
                if body.all == true { model.unassignAll() } else { try model.unassign(windows: body.windows ?? []) }
                return nil
            }
        case ("POST", "splits", 2) where parts[1] == "fractions":
            guard let body = decode(FractionsBody.self, request) else { return failure(400, "Body must be {\"path\": [integer], \"fractions\": [number]}") }
            return change { try $0.setFractions(at: body.path, body.fractions); return nil }
        case ("POST", "windows", 3) where parts[2] == "focus":
            guard let id, wm.focusAndRaise(id) else { return failure(404, "Unknown window \(parts[1])") }
            return state()
        case ("POST", "layout", 1):
            guard let body = decode(LayoutBody.self, request) else { return failure(400, "Body must be a layout request") }
            return change { try $0.arrange(root: body.root, workspace: body.workspace); return nil }
        case ("POST", "workspaces", 1):
            guard let body = decode(CreateWorkspaceBody.self, request) else { return failure(400, "Body must be {\"name\": string, \"root\"?: layout node}") }
            var created: WorkspaceID?
            let error = apply { created = try $0.createWorkspace(name: body.name, root: body.root); return nil }
            return respond(error, newWorkspace: created)
        case ("POST", "workspaces", 3) where parts[2] == "switch":
            guard let id else { return failure(404, "Unknown workspace \(parts[1])") }
            return change { try $0.switchWorkspace(id) }
        case ("PATCH", "workspaces", 2):
            guard let id else { return failure(404, "Unknown workspace \(parts[1])") }
            guard let body = decode(UpdateWorkspaceBody.self, request), body.name != nil || body.index != nil else {
                return failure(400, "Body must be {\"name\"?: string, \"index\"?: integer}")
            }
            return change { model in
                if let name = body.name { try model.renameWorkspace(id, name: name) }
                if let index = body.index { try model.moveWorkspace(id, to: index) }
                return nil
            }
        case ("DELETE", "workspaces", 2):
            guard let id else { return failure(404, "Unknown workspace \(parts[1])") }
            return change { try $0.deleteWorkspace(id) }
        default:
            let known = ["state", "actions", "commands", "layout", "openapi.json", "windows", "panes", "unassign", "splits", "workspaces"]
            return failure(parts.first.map(known.contains) == true ? 405 : 404, "No route for \(request.method) \(request.path)")
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, _ request: HTTPRequest) -> T? {
        try? JSONDecoder().decode(type, from: request.body)
    }

    private func apply(_ edit: (inout Model) throws -> WindowID?) -> ModelError? {
        var failed: ModelError?
        wm.perform { model in
            do { return try edit(&model) } catch let error as ModelError { failed = error } catch {}
            return nil
        }
        return failed
    }

    private func change(_ edit: (inout Model) throws -> WindowID?) -> HTTPResponse {
        respond(apply(edit))
    }

    private func respond(_ error: ModelError?, newPane: PaneID? = nil, newWorkspace: WorkspaceID? = nil) -> HTTPResponse {
        guard let error else { return state(newPane: newPane, newWorkspace: newWorkspace) }
        if case .invalid = error { return failure(400, error.message) }
        return failure(404, error.message)
    }

    private func state(newPane: PaneID? = nil, newWorkspace: WorkspaceID? = nil) -> HTTPResponse {
        guard let data = try? JSONEncoder().encode(wm.model.state(newPane: newPane, newWorkspace: newWorkspace)) else { return failure(500, "Could not encode state") }
        return HTTPResponse(status: 200, body: data)
    }

    private func actions() -> HTTPResponse {
        let list: [[String: Any]] = registry.actions.map {
            [
                "name": $0.name,
                "title": $0.title,
                "shortcut": $0.shortcut?.display ?? NSNull(),
                "description": $0.description,
            ]
        }
        let data = (try? JSONSerialization.data(withJSONObject: list)) ?? Data("[]".utf8)
        return HTTPResponse(status: 200, body: data)
    }

    private func commandList() -> HTTPResponse {
        let list: [[String: Any]] = commands.list().map {
            ["name": $0.name, "input": $0.input ?? NSNull(), "description": $0.description ?? NSNull(), "file": $0.file]
        }
        let data = (try? JSONSerialization.data(withJSONObject: list)) ?? Data("[]".utf8)
        return HTTPResponse(status: 200, body: data)
    }

    private func openAPI() -> HTTPResponse {
        let fallback = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("my/tools/panes/api/openapi.json")
        let bundled = Bundle.main.url(forResource: "openapi", withExtension: "json")
        guard let data = bundled.flatMap({ try? Data(contentsOf: $0) }) ?? (try? Data(contentsOf: fallback)) else {
            return failure(404, "openapi.json not found")
        }
        return HTTPResponse(status: 200, body: data)
    }

    private func failure(_ status: Int, _ message: String) -> HTTPResponse {
        let data = (try? JSONSerialization.data(withJSONObject: ["error": message])) ?? Data()
        return HTTPResponse(status: status, body: data)
    }
}
