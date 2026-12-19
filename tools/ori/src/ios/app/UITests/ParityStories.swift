import XCTest

/// Not a test: draws each parity story (`design/parity/stories.json`) on the look seed and writes the app's accessibility tree, as
/// `XCUIApplication.debugDescription` prints it, to `$PARITY_OUT/<story>.txt` for the retired `scripts/parity-components.ts ios`, which reads
/// the components and variants from its identifiers and labels. Run through `bun run ios:test ParityStories`, which seeds the look seed.
final class ParityStories: XCTestCase {
    func testStories() throws {
        let environment = ProcessInfo.processInfo.environment
        let out = environment["PARITY_OUT"]!
        let data = try Data(contentsOf: URL(fileURLWithPath: environment["PARITY_STORIES"]!))
        let stories = (try JSONSerialization.jsonObject(with: data) as! [String: Any])["stories"] as! [[String: Any]]
        try FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        var first = true
        for story in stories {
            let id = story["id"] as! String
            let page = story["page"] as! String
            let ios = story["ios"] as? [String: Any] ?? [:]
            let steps = ios["steps"] as? [[String: Any]] ?? story["steps"] as? [[String: Any]] ?? []
            let app = XCUIApplication()
            // A `hold` step is the app's `-oriHold`: that write never leaves, so the story ends while it is in flight.
            let holds = steps.compactMap { $0["hold"] as? String }.flatMap { ["-oriHold", $0] }
            app.launchArguments = OriService.launchArguments + (page == "trash" ? [] : ["-oriOpen", page]) + holds
            app.launch()
            // The first launch fills the empty replica through its first sync before the page has rows.
            _ = app.cells.firstMatch.waitForExistence(timeout: first ? 60 : 20)
            first = false
            sleep(2)
            for step in steps { take(step, in: app) }
            sleep(2)
            try app.debugDescription.write(toFile: "\(out)/\(id).txt", atomically: true, encoding: .utf8)
            try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(id).png"))
            app.terminate()
        }
    }

    /// One story step (`Step` in `scripts/realisation.ts`) with the phone's own input: a right click is a long press, a hover is
    /// nothing, Add is the `+`, Edit is Rename in the row's menu, text goes to the draft or the open prompt, keys come from the
    /// simulator's hardware keyboard (Enter as Return), `hold` was given at launch, and `details`, `palette`, `trash` and `tap`
    /// (a button by its label, the open prompt's first) are iOS's own steps.
    private func take(_ step: [String: Any], in app: XCUIApplication) {
        let row = { (title: String) in app.staticTexts[title].firstMatch }
        if step["trash"] != nil {
            let trash = app.buttons["Trash"].exists ? app.buttons["Trash"] : app.staticTexts["Trash"]
            if trash.waitForExistence(timeout: 10) { trash.tap() }
        } else if let title = step["expand"] as? String {
            let chevron = app.buttons["Expand \(title)"]
            if chevron.waitForExistence(timeout: 10) { chevron.tap() }
        } else if let title = step["rightClick"] as? String {
            if row(title).waitForExistence(timeout: 10) { row(title).press(forDuration: 1.2) }
        } else if let title = step["edit"] as? String {
            let item = app.buttons.matching(NSPredicate(format: "label == %@", title)).firstMatch
            if item.waitForExistence(timeout: 10) { item.press(forDuration: 1.2) }
            let rename = app.buttons["Rename"].firstMatch
            if rename.waitForExistence(timeout: 10) { rename.tap() }
            _ = app.alerts.textFields.firstMatch.waitForExistence(timeout: 10)
        } else if let label = step["tap"] as? String {
            let button = app.alerts.count > 0 ? app.alerts.buttons[label].firstMatch : app.buttons[label].firstMatch
            if button.waitForExistence(timeout: 10) { button.tap() }
        } else if step["add"] != nil {
            let add = app.descendants(matching: .any)["new-item"].firstMatch
            if add.waitForExistence(timeout: 10) { add.tap() }
            _ = app.descendants(matching: .any)["draft-field"].firstMatch.waitForExistence(timeout: 10)
        } else if step["details"] != nil {
            let details = app.descendants(matching: .any)["details-button"].firstMatch
            if details.waitForExistence(timeout: 10) {
                details.tap()
                sleep(1)
                // Drag the sheet to its tall detent so the accessibility tree lists every field, not the few in the medium sheet.
                let window = app.windows.firstMatch
                window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32)).press(forDuration: 0.1, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.05)))
            }
        } else if step["palette"] != nil {
            let search = app.descendants(matching: .any)["search-pill"].firstMatch
            if search.waitForExistence(timeout: 10) { search.tap() }
        } else if let text = step["type"] as? String {
            let draft = app.descendants(matching: .any)["draft-field"].firstMatch
            let field = draft.exists ? draft : app.alerts.count > 0 ? app.alerts.textFields.firstMatch : app.textFields.firstMatch
            if field.waitForExistence(timeout: 10) { field.typeText(text) }
            // A typed prefix changes the draft's type, which rewrites its text; keys sent meanwhile are lost.
            sleep(1)
        } else if let keys = step["keys"] as? [String] {
            for key in keys {
                switch key {
                case "Enter": app.typeText("\n")
                case "Escape": app.typeKey(XCUIKeyboardKey.escape, modifierFlags: [])
                default: print("ParityStories: no iOS key for \(key)")
                }
                sleep(1)
            }
        } else if step["hover"] == nil, step["hold"] == nil {
            print("ParityStories: iOS cannot take \(step)")
        }
    }
}
