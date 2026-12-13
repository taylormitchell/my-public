import XCTest

/// Step 4's flows in `ios-test/step4/` (a todo `Step4 todo`, `step4-notes.md`, a folder `Step4 folder`, the headings from `step4-section.md`, `step4-db.uri`). Screenshots go to $MOCKUP_OUT as `step4-*.png`.
/// `testTrash` makes its own two todos and removes them in the app, because Trash contents do not sync and so only what the phone removed can be restored there.
/// Run: `bun run ios:test CreationFlows` from `tools/ori` (several suites, `--backend rust|both`: docs/IOS.md). Its scratch workspace comes from `src/ios/test/fixture.ts`.
final class CreationFlows: XCTestCase {
    private let out = ProcessInfo.processInfo.environment["MOCKUP_OUT"] ?? "/tmp/m"
    private let folder = "ios-test/step4"
    private var app = XCUIApplication()

    /// What a failing step saw: the screen and the accessibility tree, beside the step screenshots (`--keep` keeps them).
    override func record(_ issue: XCTIssue) {
        guard issue.type == .assertionFailure || issue.type == .thrownError else { return super.record(issue) }
        let name = self.name.filter { $0.isLetter || $0.isNumber }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/failure-\(name).png"))
        try? app.debugDescription.write(toFile: "\(out)/failure-\(name).txt", atomically: true, encoding: .utf8)
        super.record(issue)
    }

    private func launch(open path: String? = nil, arguments: [String] = []) {
        app = XCUIApplication()
        app.launchArguments = (path.map { ["-oriOpen", $0] } ?? []) + OriService.launchArguments + arguments
        app.launch()
    }

    private func shot(_ name: String) throws {
        sleep(2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/step4-\(name).png"))
    }

    private func wait(_ element: XCUIElement, _ what: String, timeout: TimeInterval = 60, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "no \(what)", line: line)
    }

    private func tapPrefix(_ prefix: String, line: UInt = #line) {
        let element = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
        wait(element, prefix, line: line)
        element.tap()
    }

    private func tap(_ label: String, line: UInt = #line) {
        let element = app.buttons[label].firstMatch
        wait(element, label, line: line)
        element.tap()
    }

    func testCreateItems() throws {
        launch(open: folder)
        wait(app.buttons["Step4 todo"].firstMatch, "folder rows")
        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        try shot("01-draft")
        field.typeText("Created text item\n")
        wait(app.staticTexts["Created text item"], "text item row")
        typeInDraft("[] ", then: "Created todo\n")
        wait(app.buttons["glyph-Created todo"], "todo row")
        // A typed prefix turns only a text draft (NEW-06); the todo's continuation is a todo draft, so the folder starts afresh.
        app.buttons["Done"].tap()
        tap("new-item")
        typeInDraft("> ", then: "Created folder")
        try shot("02-composing")
        app.buttons["Done"].tap()
        wait(app.buttons["Created folder"], "folder row")
        try shot("03-created")
    }

    /// A todo typed on Today lands in the Todos destination and shows as one of Today's results (QRY-14). From Return to
    /// the settled list, no row vanishes and comes back, and the pending row and the todo's row are never both drawn nor
    /// both missing (EDT-09), frame by frame in the app's frame log (`FrameLog`). Writes wait 2 s to widen the window.
    func testCreateFromTodayDoesNotFlicker() throws {
        launch(open: "views/today", arguments: ["-oriWriteDelay", "2"])
        wait(app.buttons["glyph-Water the plants"], "Today's rows")
        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        field.typeText("Flicker check\n")
        wait(app.buttons["glyph-Flicker check"], "the created todo's row", timeout: 30)
        sleep(2)
        app.buttons["Done"].tap()
        sleep(1)

        let log = try String(contentsOfFile: ProcessInfo.processInfo.environment["ORI_TEST_DIR"]! + "/frames.log", encoding: .utf8)
        var frames: [(frame: Int, keys: [String], pending: [String])] = []
        for line in log.split(separator: "\n") {
            let fields = line.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
            guard fields.count == 5, fields[1] == "views/today", let frame = Int(fields[0]) else { continue }
            let entry = (frame, fields[2].split(separator: ",").map(String.init), fields[3].split(separator: ",").map { String($0.split(separator: "=")[0]) })
            if frames.last?.frame == frame { frames[frames.count - 1] = entry } else { frames.append(entry) }
        }
        let report = frames.map { "\($0.frame): \($0.keys.joined(separator: ", "))" }.joined(separator: "\n")
        let pending = Set(frames.flatMap(\.pending))
        XCTAssertEqual(pending.count, 1, "one pending row\n\(report)")
        guard let submitted = frames.first(where: { !$0.pending.isEmpty }), let last = frames.last else { return XCTFail("no frames\n\(report)") }
        let created = last.keys.filter { !submitted.keys.contains($0) }
        XCTAssertEqual(created.count, 1, "the created todo's row\n\(report)")
        for key in Set(frames.flatMap(\.keys)) {
            let at = frames.indices.filter { frames[$0].keys.contains(key) }
            XCTAssertTrue(zip(at, at.dropFirst()).allSatisfy { $1 == $0 + 1 }, "\(key) vanished and came back\n\(report)")
        }
        for (stand, real) in pending.flatMap({ id in created.map { (id, $0) } }) {
            for index in frames.indices {
                let (shows, had) = (frames[index].keys, index > 0 ? frames[index - 1].keys : [])
                XCTAssertFalse(shows.contains(stand) && shows.contains(real), "the pending row and \(real) both drawn at frame \(frames[index].frame)\n\(report)")
                XCTAssertFalse(had.contains(stand) && !shows.contains(stand) && !shows.contains(real), "the pending row left before \(real) arrived at frame \(frames[index].frame)\n\(report)")
            }
        }
    }

    /// Every editor has a visible way to put the keyboard away: the keyboard bar's Done and a tap elsewhere on the page, for
    /// a draft on Today and a text item edited in place. Typing `/` in an empty draft or an existing blank text opens the type
    /// menu (NEW-05): Todo turns a text draft into a todo draft, and on the blank text stages a todo that replaces it.
    func testKeyboardDismissAndTypeMenu() throws {
        let folder = OriService.post("/directory/create", ["title": "Blank texts", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["", "Kept text"], "position": "top"])
        launch(open: "views/today")
        wait(app.buttons["glyph-Water the plants"], "Today's rows")
        let editingEnds = { (field: XCUIElement, what: String) in
            let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: field)
            XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "still editing after \(what)")
        }

        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        wait(app.buttons["Done"], "the keyboard bar's Done")
        try shot("10-draft-keyboard-bar")
        app.buttons["Done"].tap()
        editingEnds(field, "Done")

        tap("new-item")
        wait(field, "draft field")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.42)).tap()
        editingEnds(field, "a tap elsewhere")

        launch(open: folder)
        wait(app.staticTexts["Kept text"], "the folder's texts")
        tap("new-item")
        typeInDraft("/", then: "to")
        wait(app.buttons["slash-Todo"], "the type menu")
        try shot("11-type-menu")
        app.buttons["slash-Todo"].tap()
        let todoDraft = XCTNSPredicateExpectation(predicate: NSPredicate(format: "placeholderValue == 'New Todo'"), object: field)
        XCTAssertEqual(XCTWaiter().wait(for: [todoDraft], timeout: 10), .completed, "the draft did not become a todo")
        field.typeText("Typed after slash\n")
        wait(app.buttons["glyph-Typed after slash"], "the todo from the type menu", timeout: 30)
        app.buttons["Done"].tap()

        let blank = app.staticTexts["Blank text item"].firstMatch
        wait(blank, "the blank text")
        blank.tap()
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        wait(app.buttons["Done"], "the keyboard bar's Done while editing a text")
        try shot("12-text-keyboard-bar")
        editor.typeText("/")
        wait(app.buttons["slash-Todo"], "the type menu on a blank text")
        app.buttons["slash-Todo"].tap()
        editor.typeText("Replaced blank\n")
        wait(app.buttons["glyph-Replaced blank"], "the todo that replaced the blank text", timeout: 30)
        XCTAssertFalse(app.staticTexts["Blank text item"].exists, "the blank text stayed")

        app.staticTexts["Kept text"].tap()
        wait(editor, "the text editor")
        app.buttons["Done"].tap()
        editingEnds(editor, "Done while editing a text")
    }

    /// Types a type prefix, lets the draft change type (which rewrites its text), then the rest; keys sent while it rewrites are lost.
    private func typeInDraft(_ prefix: String, then text: String) {
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
        XCTAssertEqual(XCTWaiter().wait(for: [focused], timeout: 20), .completed, "draft did not take focus")
        field.typeText(prefix)
        sleep(1)
        field.typeText(text)
    }

    func testNewMenu() throws {
        launch(open: folder)
        wait(app.buttons["Step4 todo"].firstMatch, "folder rows")
        app.buttons["new-item"].press(forDuration: 1.2)
        wait(app.buttons["Markdown Note"], "type menu")
        try shot("04-new-menu")
    }

    func testQuickNote() throws {
        launch()
        tap("new-item")
        let editor = app.textViews["file-editor"]
        wait(editor, "editor")
        editor.tap()
        editor.typeText("Step4 quick note")
        tap("Save")
        try shot("05-quick-note")
    }

    func testSearch() throws {
        launch()
        let search = app.searchFields.firstMatch
        wait(search, "search field")
        search.tap()
        try shot("06-search")
        search.typeText("Step4 todo")
        let result = app.buttons["Step4 todo"].firstMatch
        wait(result, "result")
        try shot("07-search-results")
        result.tap()
        wait(app.navigationBars.firstMatch, "opened todo")
        try shot("08-search-opened")
    }

    func testPaletteShowsBestMatchByTheField() throws {
        launch()
        let pill = app.descendants(matching: .any)["search-pill"].firstMatch
        wait(pill, "search pill")
        pill.tap()
        let field = app.descendants(matching: .any)["palette-field"].firstMatch
        wait(field, "palette field")
        field.typeText("Step4")
        let best = app.buttons["Step4 todo"].firstMatch
        wait(best, "best match")
        XCTAssertTrue(best.isHittable, "best match is on screen without scrolling")
        XCTAssertLessThan(best.frame.maxY, field.frame.minY, "best match sits just above the field")
        try shot("07b-palette-results")
    }

    func testLayoutsGroupFilter() throws {
        launch(open: folder)
        wait(app.buttons["Step4 todo"].firstMatch, "folder rows")
        try shot("09-document")
        tap("View Options")
        try shot("10-view-options")
        tapPrefix("View As")
        tap("Cards")
        wait(app.scrollViews.firstMatch, "cards grid")
        try shot("11-cards")
        tap("View Options")
        tapPrefix("View As")
        try shot("11b-view-as-menu")
        tap("Icons")
        try shot("12-icons")
        tap("View Options")
        tapPrefix("View As")
        tap("Document")
        tap("View Options")
        tapPrefix("Group By")
        try shot("13-group-menu")
        tap("Type")
        try shot("14-grouped")
        tap("View Options")
        tapPrefix("Group By")
        tap("None")
        tap("View Options")
        tap("Filter…")
        wait(app.navigationBars["Filter"], "filter sheet")
        try shot("15-filter")
        tap("Cancel")
    }

    func testNewQuery() throws {
        launch(open: folder)
        tap("View Options")
        tap("Save View as Query…")
        let name = app.textFields["query-name"]
        wait(name, "name field")
        name.tap()
        name.typeText("step4 query \(Int(Date().timeIntervalSince1970) % 100000)")
        app.swipeUp()
        sleep(2)
        try shot("16-new-query")
        tap("Create")
        wait(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'step4 query'")).firstMatch, "query page")
        try shot("17-query-created")
    }

    func testSectionZoom() throws {
        launch(arguments: ["-oriZoom", "\(folder)|\(folder)/step4-section.md"])
        wait(app.staticTexts["Intro under the heading."], "section rows")
        try shot("18-section")
        tap("New Item")
        try shot("19-section-draft")
    }

    /// Step 2's heading menu reaches section zoom and the composer through Zoom into section and Add to section.
    func testHeadingMenu() throws {
        launch(open: folder)
        let heading = app.buttons["Step4 section"].firstMatch
        wait(heading, "heading row")
        heading.press(forDuration: 1.2)
        try shot("29-heading-menu")
        tap("Zoom into section")
        wait(app.staticTexts["Intro under the heading."], "zoomed section")
        try shot("30-heading-zoomed")
    }

    func testMarkdownEdit() throws {
        launch(open: folder)
        tap("step4-notes.md")
        tap("Edit")
        let editor = app.textViews["file-editor"]
        wait(editor, "editor")
        editor.tap()
        editor.typeText("\nEdited from iOS")
        try shot("20-markdown-edit")
        tap("Save")
        wait(app.buttons["Edit"], "back in the rendered file")
        try shot("21-markdown-saved")
    }

    func testTrash() throws {
        for title in ["Step4 restore me", "Step4 delete me"] { OriService.post("/todo/create", ["title": title, "parentPath": folder]) }
        launch(open: folder)
        for title in ["Step4 restore me", "Step4 delete me"] {
            let row = app.buttons[title].firstMatch
            wait(row, title, timeout: 120)
            row.swipeLeft()
            tap("Delete")
            XCTAssertTrue(row.waitForNonExistence(timeout: 20), "\(title) was not removed")
        }
        app.terminate()
        launch()
        app.staticTexts["Trash"].firstMatch.tap()
        let restore = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'step4-restore'")).firstMatch
        wait(restore, "trashed todo")
        try shot("22-trash")
        restore.swipeRight()
        tap("Restore")
        sleep(2)
        // Records of earlier runs can still be in the list, so count the rows rather than expect none.
        let removable = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'step4-delete'"))
        let remove = removable.firstMatch
        wait(remove, "second trashed todo")
        let before = removable.count
        remove.swipeLeft()
        tap("Delete")
        wait(app.buttons["Delete Permanently"], "confirmation")
        try shot("23-trash-confirm")
        app.buttons["Delete Permanently"].tap()
        let deadline = Date().addingTimeInterval(15)
        while removable.count >= before, Date() < deadline { usleep(300_000) }
        XCTAssertLessThan(removable.count, before, "the deleted todo is still in Trash")
        try shot("24-trash-after")
    }

    func testSettingsAndHelp() throws {
        launch()
        tap("More")
        tap("Workspace Settings")
        wait(app.navigationBars["Workspace Settings"], "settings")
        try shot("25-settings")
        tap("Cancel")
        XCTAssertTrue(app.navigationBars["Workspace Settings"].waitForNonExistence(timeout: 20), "settings did not close")
        tap("More")
        tap("Help")
        wait(app.navigationBars["Help"], "help")
        try shot("26-help")
    }

    func testDatabase() throws {
        launch(open: folder)
        tap("step4-db")
        wait(app.staticTexts["Oatmeal"], "rows")
        try shot("27-database")
        let sql = app.textFields["sql-field"].exists ? app.textFields["sql-field"] : app.textViews["sql-field"]
        sql.tap()
        sql.typeText("select name from meals where kcal < 400")
        tap("Run")
        sleep(2)
        try shot("28-database-sql")
    }
}
