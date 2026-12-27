import XCTest

/// Drives the app against a scratch workspace (`ios-test/`, which holds the todos `Native test todo` and `Native parent todo` with `Native child todo`, `sub folder`, `notes.md` and `page.html`) and writes a screenshot after each step to $MOCKUP_OUT. It completes, reopens and re-statuses `Native test todo`.
/// Run: `bun run ios:test OriFlows` from `tools/ori` (several suites, `--backend rust|both`: docs/IOS.md). Its scratch workspace comes from `src/ios/test/fixture.ts`.
final class OriFlows: XCTestCase {
    private let out = ProcessInfo.processInfo.environment["MOCKUP_OUT"] ?? "/tmp/m"
    private var app = XCUIApplication()

    private func launch(open path: String? = nil) {
        app = XCUIApplication()
        app.launchArguments = (path.map { ["-oriOpen", $0] } ?? []) + OriService.launchArguments
        app.launch()
    }

    private func shot(_ name: String) throws {
        sleep(2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/ori-\(name).png"))
    }

    private func tap(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = app.buttons[label].firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(label)", file: file, line: line)
        element.tap()
    }

    /// Disclosure is shared and persists between runs, so a row may already be open.
    private func expand(_ title: String) {
        let closed = app.buttons["Expand \(title)"].firstMatch
        if closed.waitForExistence(timeout: 20) { closed.tap() }
        XCTAssertTrue(app.buttons["Collapse \(title)"].waitForExistence(timeout: 20))
    }

    private func back() { app.navigationBars.buttons.firstMatch.tap() }

    /// A page draws its rows. `ios:testflight` runs this alone on a Release build before it uploads.
    func testPageLoads() {
        launch(open: "views/today")
        XCTAssertTrue(app.buttons["Water the plants"].waitForExistence(timeout: 90))
    }

    func testHomeAndBrowsing() throws {
        launch()
        XCTAssertTrue(app.staticTexts["today"].waitForExistence(timeout: 20))
        try shot("01-home")
        app.staticTexts["today"].tap()
        XCTAssertTrue(app.navigationBars.staticTexts["today"].waitForExistence(timeout: 20))
        try shot("02-today")
        back()
        app.staticTexts["created"].tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'glyph-'")).firstMatch.waitForExistence(timeout: 20))
        back()
        app.staticTexts["my"].firstMatch.tap()
        tap("areas")
        XCTAssertTrue(app.buttons["scaffolding"].waitForExistence(timeout: 20))
        try shot("03-areas")
    }

    /// Edit Favourites on Home reorders the favourites by their handles and removes one (WSP-04). It runs after testHomeAndBrowsing, which needs both favourites.
    func testHomeEditFavourites() throws {
        launch()
        let today = app.staticTexts["today"], created = app.staticTexts["created"]
        XCTAssertTrue(today.waitForExistence(timeout: 60))
        tap("More")
        tap("Edit Favourites")
        XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 10))
        try shot("04-edit-favourites")
        let handles = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder'"))
        handles.element(boundBy: 1).press(forDuration: 0.6, thenDragTo: handles.element(boundBy: 0), withVelocity: .slow, thenHoldForDuration: 1)
        let deadline = Date().addingTimeInterval(15)
        while created.frame.minY > today.frame.minY, Date() < deadline { usleep(300_000) }
        XCTAssertLessThan(created.frame.minY, today.frame.minY, "created did not move above today")
        app.images.matching(identifier: "minus.circle.fill").firstMatch.tap()
        tap("Remove")
        XCTAssertTrue(created.waitForNonExistence(timeout: 15))
        tap("Done")
        try shot("05-favourites-edited")
        app.terminate()
        launch()
        XCTAssertTrue(today.waitForExistence(timeout: 60))
        XCTAssertFalse(created.exists)
    }

    func testFolderFilesAndTodos() throws {
        launch(open: "ios-test")
        expand("Native parent todo")
        expand("sub folder")
        XCTAssertTrue(app.buttons["Native child todo"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons["Todo inside folder"].waitForExistence(timeout: 20))
        try shot("10-folder-expanded")

        // A done todo is filtered out of its folder, so show the filtered row first; it stays open for the session.
        let show = app.buttons.matching(NSPredicate(format: "label ENDSWITH 'Show'")).firstMatch
        if show.waitForExistence(timeout: 5) { show.tap() }
        let glyph = app.descendants(matching: .any).matching(identifier: "glyph-Native test todo").firstMatch
        XCTAssertTrue(glyph.waitForExistence(timeout: 20))
        if glyph.label == "Done" {
            glyph.tap()
            XCTAssertTrue(waitForLabel(glyph, "Ready"))
        }
        glyph.tap()
        if show.waitForExistence(timeout: 20) { show.tap() }
        XCTAssertTrue(waitForLabel(glyph, "Done"))
        try shot("11-completed")
        glyph.tap()
        XCTAssertTrue(waitForLabel(glyph, "Ready"))

        glyph.press(forDuration: 1.2)
        try shot("12-status-chooser")
        app.buttons["In progress"].firstMatch.tap()
        XCTAssertTrue(waitForLabel(glyph, "In progress"))
        try shot("13-in-progress")
        glyph.press(forDuration: 1.2)
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(waitForLabel(glyph, "Done"))
        glyph.tap()
        XCTAssertTrue(waitForLabel(glyph, "Ready"))

        tap("Native parent todo")
        XCTAssertTrue(app.buttons["Native child todo"].waitForExistence(timeout: 20))
        try shot("14-todo-page")
        back()

        tap("notes.md")
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
        sleep(2)
        try shot("15-markdown")
        back()

        tap("page.html")
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
        try shot("16-html")
        app.webViews.firstMatch.links["Open notes"].tap()
        XCTAssertTrue(app.navigationBars["notes.md"].waitForExistence(timeout: 20))
        back()
        XCTAssertTrue(app.webViews.firstMatch.links["Open notes"].waitForExistence(timeout: 20))
        tap("Edit")
        let source = app.textViews["file-editor"]
        XCTAssertTrue(source.waitForExistence(timeout: 20))
        XCTAssertTrue((source.value as? String)?.contains("<h1>Hello page</h1>") == true)
        try shot("17-html-source")
        tap("Cancel")
        XCTAssertTrue(app.buttons["Edit"].waitForExistence(timeout: 20))
        // A file opened from its folder is still listed there after Back (ORI-200).
        back()
        XCTAssertTrue(app.buttons["page.html"].waitForExistence(timeout: 20))
    }

    /// Each file opens by the viewer the Rust core gives its name: code highlighted, CSV a table, JSON a tree.
    func testFileViewers() throws {
        launch(open: "ios-test/viewers")
        try shot("19-viewers-folder")
        tap("app.ts")
        let code = app.descendants(matching: .any)["code-file"].firstMatch
        let shown = code.waitForExistence(timeout: 20)
        try shot("20-code")
        XCTAssertTrue(shown)
        back()
        tap("people.csv")
        XCTAssertTrue(app.descendants(matching: .any)["table-file"].firstMatch.waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["London, UK"].firstMatch.waitForExistence(timeout: 10))
        try shot("21-table")
        back()
        tap("data.json")
        XCTAssertTrue(app.descendants(matching: .any)["json-file"].firstMatch.waitForExistence(timeout: 20))
        try shot("22-json")
    }

    func testHeadingsTextAndLinks() throws {
        launch(open: "ios-test")
        XCTAssertTrue(app.staticTexts["A plain text item under the heading"].waitForExistence(timeout: 20))
        try shot("30-headings")
        tap("Collapse Test section")
        XCTAssertTrue(app.staticTexts["A plain text item under the heading"].waitForNonExistence(timeout: 10))
        try shot("31-folded")
        tap("Expand Test section")
        XCTAssertTrue(app.staticTexts["A plain text item under the heading"].waitForExistence(timeout: 20))

        // A tap on a heading opens its section, and on a text its file (INT-15).
        tap("Test section")
        XCTAssertTrue(app.navigationBars.staticTexts["Test section"].waitForExistence(timeout: 20))
        back()
        let text = app.staticTexts["A plain text item under the heading"]
        XCTAssertTrue(text.waitForExistence(timeout: 20))
        text.tap()
        XCTAssertTrue(app.buttons["Edit"].waitForExistence(timeout: 20))
        back()

        // Edit in the long-press actions edits a text item in place, and Return at its end saves it (EDT-04).
        XCTAssertTrue(text.waitForExistence(timeout: 20))
        text.press(forDuration: 1.2)
        tap("Edit text")
        let field = app.descendants(matching: .any).matching(identifier: "text-editor").firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.typeText(" edited\n")
        XCTAssertTrue(app.staticTexts["A plain text item under the heading edited"].waitForExistence(timeout: 20))
        try shot("32-text-edited")
    }

    /// A link that replaces the stack (the Today widget's, a reminder's, `ori://open`) puts its page where another was; the page there loads its own contents.
    func testLinkOverAnOpenPageLoads() throws {
        launch(open: "ios-test")
        XCTAssertTrue(app.buttons["Native parent todo"].waitForExistence(timeout: 90))
        // `app.open` would relaunch the app; the system delivers the link to the running one, after asking.
        XCUIDevice.shared.system.open(URL(string: "ori://show/views/today")!)
        let confirm = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Open"]
        if confirm.waitForExistence(timeout: 10) { confirm.tap() }
        XCTAssertTrue(app.navigationBars.staticTexts["today"].waitForExistence(timeout: 20))
        let loaded = app.buttons["Water the plants"].waitForExistence(timeout: 20)
        try shot("39-linked-over")
        XCTAssertTrue(loaded)
    }

    /// Another client's change shows up without a manual refresh, and so does its removal. The change is made on the test host; the app's own copy of the workspace pulls it from the store, which takes up to a minute.
    func testLiveRefresh() throws {
        launch(open: "ios-test")
        XCTAssertTrue(app.buttons["Native parent todo"].waitForExistence(timeout: 90))
        let title = "Live refresh \(Int.random(in: 1000...9999))"
        let created = OriService.post("/todo/create", ["title": title, "parentPath": "ios-test"]).json["path"] as? String
        XCTAssertNotNil(created, "the test host did not create the todo")
        XCTAssertTrue(app.buttons[title].waitForExistence(timeout: 90))
        try shot("40-live-added")
        OriService.post("/remove", ["paths": [created ?? ""]])
        XCTAssertTrue(app.buttons[title].waitForNonExistence(timeout: 90))
    }

    /// Pulling a page down syncs (WSP-12): the pull's sync is held for 10 s by `-oriSyncStall`, the pull stays open until it ends, and "Syncing…" is gone after. XCUITest cannot look while the pull is open: it waits for the app to idle.
    func testPullToRefreshSyncs() throws {
        app = XCUIApplication()
        app.launchArguments = ["-oriSyncStall", "10", "-oriSyncStallOn", "pull"] + OriService.launchArguments
        app.launch()
        XCTAssertTrue(app.staticTexts["today"].waitForExistence(timeout: 20))
        let list = app.collectionViews.firstMatch
        let started = Date()
        list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).press(forDuration: 0.1, thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)))
        XCTAssertGreaterThan(Date().timeIntervalSince(started), 9, "the pull did not wait for a sync it started")
        XCTAssertFalse(app.descendants(matching: .any)["pull-syncing"].exists, "Syncing… stayed after the sync")
        XCTAssertTrue(app.staticTexts["today"].exists)
    }

    func testGroupedQueryAndError() throws {
        launch(open: "views/created")
        XCTAssertTrue(app.staticTexts["Today"].waitForExistence(timeout: 60))
        try shot("20-created")
        app.terminate()
        // Group by Agent on a query (ORI-189): the session my-pc reports groups its row.
        launch(open: "views/by-agent")
        XCTAssertTrue(app.staticTexts["Working"].waitForExistence(timeout: 60))
        XCTAssertTrue(app.buttons["Try Claude Max"].exists)
        XCTAssertFalse(app.staticTexts["Unknown"].exists)
        try shot("20-by-agent")
        app.terminate()
        launch(open: "views/agents")
        XCTAssertTrue(app.staticTexts["This view uses session, which this app version doesn't know yet"].waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["Retry"].exists)
        try shot("21-query-notice")
    }

    /// Kanban: the first column's cards show, the board scrolls to the next column, and Move to column… puts a card at the end of the column picked.
    func testKanbanColumns() throws {
        launch(open: "ios-test/kanban")
        XCTAssertTrue(app.buttons["View Options"].waitForExistence(timeout: 20))
        tap("View Options")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "View As")).firstMatch.tap()
        tap("Kanban")
        let board = app.scrollViews["kanban"]
        XCTAssertTrue(board.waitForExistence(timeout: 20))
        try shot("22-kanban")
        let hittable = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: board.buttons["kanban-card-a.md"])
        XCTAssertEqual(XCTWaiter().wait(for: [hittable], timeout: 20), .completed, "card A is not on screen")
        board.buttons["kanban-card-a.md"].press(forDuration: 1.2)
        tap("Move to column…")
        tap("Doing")
        board.swipeLeft()
        let moved = board.buttons["kanban-card-a.md"]
        let last = board.buttons["kanban-card-c.md"]
        XCTAssertTrue(moved.waitForExistence(timeout: 20))
        XCTAssertTrue(last.waitForExistence(timeout: 20))
        XCTAssertLessThan(abs(moved.frame.minX - last.frame.minX), 2, "card A sits in the Doing column")
        XCTAssertGreaterThan(moved.frame.minY, last.frame.minY, "card A is at the end of Doing")
        try shot("23-kanban-moved")
    }

    private func waitForLabel(_ element: XCUIElement, _ label: String) -> Bool {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            if element.exists, element.label == label { return true }
            usleep(300_000)
        }
        return false
    }
}
