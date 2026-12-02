import XCTest

/// Not a test: draws each parity story (`design/parity/stories.json`) on the look seed and writes the app's accessibility tree, as
/// `XCUIApplication.debugDescription` prints it, to `$PARITY_OUT/<story>.txt` for `scripts/parity-components.ts ios`, which reads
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
            let steps = story["ios"] as? [String: Any] ?? [:]
            let app = XCUIApplication()
            app.launchArguments = OriService.launchArguments + (page == "trash" ? [] : ["-oriOpen", page])
            app.launch()
            // The first launch fills the empty replica through its first sync before the page has rows.
            _ = app.cells.firstMatch.waitForExistence(timeout: first ? 60 : 20)
            first = false
            sleep(2)
            if steps["trash"] != nil {
                let trash = app.buttons["Trash"].exists ? app.buttons["Trash"] : app.staticTexts["Trash"]
                if trash.waitForExistence(timeout: 10) { trash.tap() }
            }
            if let title = steps["expand"] as? String {
                let chevron = app.buttons["Expand \(title)"]
                if chevron.waitForExistence(timeout: 10) { chevron.tap() }
            }
            if let title = steps["hold"] as? String {
                let row = app.staticTexts[title].firstMatch
                if row.waitForExistence(timeout: 10) { row.press(forDuration: 1.2) }
            }
            if steps["details"] != nil {
                let details = app.descendants(matching: .any)["details-button"].firstMatch
                if details.waitForExistence(timeout: 10) {
                    details.tap()
                    sleep(1)
                    // Drag the sheet to its tall detent so the accessibility tree lists every field, not the few in the medium sheet.
                    let window = app.windows.firstMatch
                    window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32)).press(forDuration: 0.1, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.05)))
                }
            }
            if steps["palette"] != nil {
                let search = app.descendants(matching: .any)["search-pill"].firstMatch
                if search.waitForExistence(timeout: 10) { search.tap() }
            }
            if let text = steps["type"] as? String {
                let field = app.textFields.firstMatch
                if field.waitForExistence(timeout: 10) { field.typeText(text) }
            }
            sleep(2)
            try app.debugDescription.write(toFile: "\(out)/\(id).txt", atomically: true, encoding: .utf8)
            try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(id).png"))
            app.terminate()
        }
    }
}
