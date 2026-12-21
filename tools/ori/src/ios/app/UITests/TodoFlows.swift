import XCTest

/// Drives the todo page, Details and its editors, Message assignee and comments, writing a screenshot after each step to $MOCKUP_OUT. It uses `ios-test/step3/` (`Step3 todo` with a description, a child and five comments, and `Step3 blocker`) and `areas/dev/try-claude-max`, a todo with an assignee. It never sends a message to an agent.
/// Run: `bun run ios:test TodoFlows` from `tools/ori` (several suites, `--backend rust|both`: docs/IOS.md). Its scratch workspace comes from `src/ios/test/fixture.ts`.
final class TodoFlows: XCTestCase {
    private let out = ProcessInfo.processInfo.environment["MOCKUP_OUT"] ?? "/tmp/m"
    private let todo = "ios-test/step3/step3-todo"
    private var app = XCUIApplication()

    private func launch(_ path: String? = nil) {
        app = XCUIApplication()
        app.launchArguments = ["-oriOpen", path ?? todo] + OriService.launchArguments
        app.launch()
        if path == nil || path == todo { XCTAssertTrue(any("details-button").waitForExistence(timeout: 30), "todo page did not open") }
    }

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    private func shot(_ name: String) throws {
        sleep(2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/todo-\(name).png"))
    }

    private func tap(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = app.buttons[label].firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(label)", file: file, line: line)
        element.tap()
    }

    private func tapAny(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = any(id)
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(id)", file: file, line: line)
        element.tap()
    }

    private func openDetails() {
        tapAny("details-button")
        XCTAssertTrue(app.navigationBars["Details"].waitForExistence(timeout: 20))
    }

    private func addField(_ title: String) {
        // The menu's button reports itself not hittable inside the sheet, so tap its centre.
        let label = app.staticTexts["Add Field"].firstMatch
        XCTAssertTrue(label.waitForExistence(timeout: 20))
        label.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let item = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %d", title, XCUIElement.ElementType.staticText.rawValue)).firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 20), "no \(title) in Add Field")
        item.tap()
    }

    private func clearField(_ id: String) {
        let row = any(id)
        XCTAssertTrue(row.waitForExistence(timeout: 20), "no \(id)")
        row.swipeLeft()
        tap("Clear")
        XCTAssertTrue(waitGone(row), "\(id) did not clear")
    }

    private func waitGone(_ element: XCUIElement) -> Bool {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [gone], timeout: 20) == .completed
    }

    private func type(_ id: String, _ text: String) {
        let field = any(id)
        XCTAssertTrue(field.waitForExistence(timeout: 20), "no \(id)")
        field.tap()
        field.typeText(text)
    }

    func testPageDetailsAndEditors() throws {
        launch()
        try shot("01-page")

        openDetails()
        try shot("02-details")

        addField("Schedule")
        XCTAssertTrue(any("quick-tomorrow").waitForExistence(timeout: 20))
        try shot("03-schedule")
        tapAny("quick-tomorrow")
        XCTAssertTrue(any("details-schedule").waitForExistence(timeout: 20))
        try shot("04-details-scheduled")
        clearField("details-schedule")

        addField("Reminder")
        XCTAssertTrue(app.navigationBars["Reminder"].waitForExistence(timeout: 20))
        try shot("05-reminder")
        tap("Save")
        XCTAssertTrue(any("details-reminder").waitForExistence(timeout: 20))
        clearField("details-reminder")

        addField("Blocked")
        XCTAssertTrue(app.navigationBars["Blocked"].waitForExistence(timeout: 20))
        type("blocked-reason", "Waiting on the blocker")
        app.navigationBars["Blocked"].tap()
        tapAny("blocked-blocker")
        let blocker = any("blocker-Step3 blocker")
        XCTAssertTrue(blocker.waitForExistence(timeout: 20), "the sibling todo is not offered")
        try shot("06-blocker-chooser")
        blocker.tap()
        try shot("07-blocked")
        tap("Save")
        XCTAssertTrue(any("details-blocked").waitForExistence(timeout: 20))
        try shot("08-details-blocked")

        tapAny("details-description")
        let text = any("field-text")
        XCTAssertTrue(text.waitForExistence(timeout: 20))
        try shot("09-description")
        text.tap()
        text.typeText(" (edited)")
        tap("Save")
        let edited = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "(edited)")).firstMatch
        XCTAssertTrue(edited.waitForExistence(timeout: 20), "the description did not change")
        try shot("10-description-edited")
        tapAny("details-description")
        text.tap()
        text.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: " (edited)".count))
        tap("Save")
        XCTAssertTrue(edited.waitForNonExistence(timeout: 20), "the description was not restored")
        tap("Done")
        try shot("10-page-blocked")

        openDetails()
        clearField("details-blocked")

        tap("Assign…")
        XCTAssertTrue(app.navigationBars["Assign"].waitForExistence(timeout: 20))
        try shot("11-assign")
        tap("Cancel")
        tap("Done")
    }

    /// A todo waiting on another todo is drawn blocked until that one is done (TDO-02, ORI-243). It leaves the gate done, so the other flows use their own todos.
    func testBlockedGlyphFollowsItsBlocker() throws {
        launch("ios-test/step3")
        let glyph = any("glyph-Step3 waiting")
        XCTAssertTrue(glyph.waitForExistence(timeout: 30), "no glyph for the waiting todo")
        XCTAssertEqual(glyph.label, "Blocked")
        tapAny("glyph-Step3 gate")
        wait(for: [expectation(for: NSPredicate(format: "label == %@", "Ready"), evaluatedWith: glyph)], timeout: 30)
    }

    /// Step 2's row menu opens Schedule on its own and Details at a field's editor.
    func testRowMenuSheets() throws {
        launch("ios-test/step3")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType == %d", "Step3 blocker", XCUIElement.ElementType.button.rawValue)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))

        row.press(forDuration: 1.2)
        tap("Schedule…")
        XCTAssertTrue(any("quick-tomorrow").waitForExistence(timeout: 20))
        try shot("40-schedule-sheet")
        tapAny("quick-tomorrow")
        XCTAssertTrue(any("quick-tomorrow").waitForNonExistence(timeout: 20), "the schedule sheet did not close")

        row.press(forDuration: 1.2)
        tap("Schedule…")
        app.swipeUp()
        tap("Clear Schedule")
        XCTAssertTrue(any("quick-tomorrow").waitForNonExistence(timeout: 20))

        row.press(forDuration: 1.2)
        tap("More…")
        try shot("43-more")
        tap("Reminder…")
        XCTAssertTrue(app.navigationBars["Reminder"].waitForExistence(timeout: 20), "Details did not open at the reminder")
        try shot("41-reminder-from-menu")
        tap("Save")
        XCTAssertTrue(any("details-reminder").waitForExistence(timeout: 20))
        clearField("details-reminder")
        tap("Done")

        row.press(forDuration: 1.2)
        tap("More…")
        let blocked = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Blocked…")).firstMatch
        XCTAssertTrue(blocked.waitForExistence(timeout: 20), "no Blocked…")
        blocked.tap()
        XCTAssertTrue(app.navigationBars["Blocked"].waitForExistence(timeout: 20), "Details did not open at blocked")
        try shot("42-blocked-from-menu")
        app.navigationBars.buttons.firstMatch.tap()
        tap("Done")
    }

    /// Reads a todo that has an assignee, and opens Message assignee on it without sending.
    func testAssigneeAndMessageAssignee() throws {
        launch("areas/dev/try-claude-max")
        openDetails()
        let assignee = any("details-assignee")
        XCTAssertTrue(assignee.waitForExistence(timeout: 20), "no assignee row")
        try shot("30-details-assignee")
        tap("Message assignee…")
        XCTAssertTrue(any("agent-message").waitForExistence(timeout: 20))
        try shot("31-message-assignee")
    }

    /// A plugin's command with input opens the generic form (Start agent… on a todo with no assignee), and a linked item's details open as a sheet.
    func testPluginFormAndLinkDetails() throws {
        launch()
        openDetails()
        tap("Start agent…")
        XCTAssertTrue(any("plugin-field-prompt").waitForExistence(timeout: 20), "the Start agent form did not open")
        try shot("50-start-agent-form")
        tap("Cancel")
        tap("Done")

        launch("areas/dev")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND elementType == %d", "Try Claude Max", XCUIElement.ElementType.button.rawValue)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        try shot("51-agent-row")
        row.press(forDuration: 1.2)
        tap("More…")
        try shot("52-more-agent")
        app.searchFields["Search Commands"].tap()
        app.typeText("Link details")
        tap("Link details…")
        XCTAssertTrue(any("link-details").waitForExistence(timeout: 20), "the link details did not open")
        try shot("53-link-details")
    }

    func testComments() throws {
        launch()
        // The section's fold is shared and persists between runs.
        XCTAssertTrue(any("comments-header").waitForExistence(timeout: 20))
        if !any("add-comment").waitForExistence(timeout: 3) { tapAny("comments-header") }
        let older = any("show-older")
        XCTAssertTrue(older.waitForExistence(timeout: 20))
        try shot("20-comments")
        older.tap()
        XCTAssertFalse(older.waitForExistence(timeout: 3))
        try shot("21-comments-all")

        tapAny("add-comment")

        type("comment-text", "Added by the todo UI test")
        try shot("22-add-comment")
        tapAny("comment-add")
        let added = any("comment-Added by the todo UI test")
        XCTAssertTrue(added.waitForExistence(timeout: 20), "the new comment is not listed")
        added.press(forDuration: 1.2)
        try shot("23-comment-menu")
        tap("Open")
        XCTAssertTrue(any("comment-menu").waitForExistence(timeout: 20))
        try shot("24-comment-page")
        tapAny("comment-menu")
        try shot("25-comment-page-menu")
        tap("Delete")
        XCTAssertTrue(any("details-button").waitForExistence(timeout: 20))
    }
}
