import XCTest

/// Drives step 2's row actions in `ios-test/step2/` (the todos `Step2 todo A`, `B`, `C`, folders `Step2 folder` and `Step2 target`, `step2-heading.md`, `step2-text-item.md`, `step2-notes.md` and the link `Step2 link`) and writes a screenshot after each step to $MOCKUP_OUT.
/// Run: `bun run ios:test RowActionFlows` from `tools/ori` (several suites, `--backend rust|both`: docs/IOS.md). Its scratch workspace comes from `src/ios/test/fixture.ts`.
final class RowActionFlows: XCTestCase {
    private let out = ProcessInfo.processInfo.environment["MOCKUP_OUT"] ?? "/tmp/m"
    private let folder = "ios-test/step2"
    private var app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = arguments(folder)
        app.launch()
    }

    /// The lift tests turn on the lift that the other launches leave off.
    private func arguments(_ path: String) -> [String] {
        ["-oriOpen", path] + OriService.launchArguments + (name.contains("testLift") ? ["-oriLift", "YES"] : [])
    }

    private func shot(_ name: String) throws {
        sleep(2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/rows-\(name).png"))
    }

    private func row(_ label: String) -> XCUIElement {
        let element = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND (elementType == %d OR elementType == %d)", label, XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.staticText.rawValue)).firstMatch
        if !element.waitForExistence(timeout: 20) { try? shot("debug-no-row") }
        XCTAssertTrue(element.exists, "no row \(label)")
        return element
    }

    /// A row opens from its swipe-left action: a tap on its words edits them.
    private func openRow(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = app.buttons[label].firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(label)", file: file, line: line)
        element.swipeLeft()
        let open = app.buttons["Open"].firstMatch
        if open.waitForExistence(timeout: 3) { open.tap() }
    }

    /// A sheet ends with Remove, named by its effect: a link's deletes the link rather than the item it points to (ORG-04).
    private func menu(_ label: String, last: String = "Remove (Delete item)") {
        let element = row(label)
        element.press(forDuration: 1.2)
        if !app.buttons[last].waitForExistence(timeout: 5) { try? shot("debug-no-menu") }
        XCTAssertTrue(app.buttons[last].waitForExistence(timeout: 10), "no menu on \(label)")
    }

    private func selected(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func dismissMenu() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.45)).tap()
        XCTAssertTrue(app.buttons["Message assignee…"].waitForNonExistence(timeout: 10))
    }

    private func glyph(_ title: String) -> XCUIElement {
        let element = app.descendants(matching: .any).matching(identifier: "glyph-\(title)").firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 20))
        return element
    }

    private func waitForLabel(_ element: XCUIElement, _ label: String) -> Bool {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            if element.exists, element.label == label { return true }
            usleep(300_000)
        }
        return false
    }

    func testMenusPerType() throws {
        menu("Step2 todo A")
        try shot("05-menu-todo")
        dismissMenu()
        menu("Step2 folder")
        try shot("menu-folder")
        dismissMenu()
        menu("Step2 heading")
        try shot("06-menu-heading")
        dismissMenu()
        menu("Step2 text item")
        try shot("menu-text")
        dismissMenu()
        menu("step2-notes.md")
        try shot("menu-markdown")
        dismissMenu()
        menu("Step2 link", last: "Remove (Delete link)")
        try shot("menu-link")
    }

    func testScheduleTileAndSwipes() throws {
        let todo = glyph("Step2 todo A")
        XCTAssertTrue(waitForLabel(todo, "Ready"), "Step2 todo A starts as \(todo.label)")
        menu("Step2 todo A")
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(waitForLabel(todo, "Scheduled"), "Tomorrow did not schedule")
        try shot("schedule-tomorrow")
        row("Step2 todo A").swipeRight()
        app.buttons["Today"].firstMatch.tap()
        XCTAssertTrue(waitForLabel(todo, "Ready"), "Today swipe did not reschedule")
        row("Step2 todo B").swipeLeft()
        XCTAssertTrue(app.buttons["Delete"].waitForExistence(timeout: 10))
        try shot("04-swipe")
        row("Step2 todo B").swipeRight()
    }

    func testRename() throws {
        menu("Step2 todo C")
        app.buttons["Rename"].firstMatch.tap()
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        try shot("rename-alert")
        field.clearAndType("Step2 renamed")
        app.alerts.buttons["Rename"].tap()
        _ = row("Step2 renamed")
        menu("Step2 renamed")
        app.buttons["Rename"].firstMatch.tap()
        let again = app.alerts.textFields.firstMatch
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        again.clearAndType("Step2 todo C")
        app.alerts.buttons["Rename"].tap()
        _ = row("Step2 todo C")
    }

    func testMoveRemoveUndo() throws {
        menu("Step2 todo B")
        app.buttons["Move to…"].firstMatch.tap()
        try shot("27-move")
        let target = app.buttons["move-\(folder)/Step2 target"].firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 20))
        target.tap()
        XCTAssertTrue(app.buttons["Step2 todo B"].waitForNonExistence(timeout: 20))
        openRow("Step2 target")
        menu("Step2 todo B")
        app.buttons["Move to…"].firstMatch.tap()
        let back = app.buttons["move-\(folder)"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 20))
        back.tap()
        XCTAssertTrue(app.buttons["Step2 todo B"].waitForNonExistence(timeout: 20))
        app.navigationBars.buttons.firstMatch.tap()
        _ = row("Step2 todo B")

        menu("Step2 text item")
        app.buttons["Remove (Delete item)"].tap()
        XCTAssertTrue(app.buttons["Step2 text item"].waitForNonExistence(timeout: 20))
        try shot("removed-undo")
        app.buttons["undo"].tap()
        _ = row("Step2 text item")

        // The page menu's Undo reverses the latest remaining step, moving B back into the target, and the notice's Redo reapplies it.
        app.buttons["View Options"].tap()
        let undo = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Undo'")).firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 10))
        try shot("undo-menu")
        undo.tap()
        XCTAssertTrue(app.buttons["Step2 todo B"].waitForNonExistence(timeout: 20))
        XCTAssertTrue(app.buttons["redo"].waitForExistence(timeout: 10))
        try shot("undo-notice")
        app.buttons["redo"].tap()
        _ = row("Step2 todo B")
    }

    private func titleMenu(_ title: String) -> XCUIElement {
        app.navigationBars.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
    }

    /// The opened folder's title menu lists its own commands; Rename renames it and the page follows its new path.
    func testPageCommands() throws {
        openRow("Step2 folder")
        XCTAssertTrue(app.navigationBars.staticTexts["Step2 folder"].waitForExistence(timeout: 20))
        titleMenu("Step2 folder").tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Add to favourites'")).firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Move to…"].exists)
        try shot("page-commands")
        for (from, to) in [("Step2 folder", "Step2 folder renamed"), ("Step2 folder renamed", "Step2 folder")] {
            if !app.buttons["Rename"].exists { titleMenu(from).tap() }
            app.buttons["Rename"].firstMatch.tap()
            let field = app.alerts.textFields.firstMatch
            XCTAssertTrue(field.waitForExistence(timeout: 10))
            XCTAssertEqual(field.value as? String, from)
            field.clearAndType(to)
            app.alerts.buttons["Rename"].tap()
            XCTAssertTrue(app.navigationBars.staticTexts[to].waitForExistence(timeout: 20), "no page \(to)")
            XCTAssertFalse(app.buttons["Retry"].exists)
        }
    }

    func testMoreSheet() throws {
        menu("Step2 todo A")
        app.buttons["More…"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Step2 todo A"].waitForExistence(timeout: 10))
        try shot("23-more")
        let search = app.searchFields.firstMatch
        search.tap()
        search.typeText("week")
        XCTAssertTrue(app.buttons["This weekend"].waitForExistence(timeout: 10))
        try shot("more-search")
        XCTAssertFalse(app.buttons["Copy text"].exists)
        app.buttons["Close"].firstMatch.tap()
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["Done"].waitForNonExistence(timeout: 10))
    }

    /// Holding a row lifts it once the finger moves (the menu shows first). It drops between rows; over a folder or a todo it goes inside and that opens; and dropped back between top-level rows it comes out. `ori-view` places each drop.
    func testLift() throws {
        let order = todos()
        lift(order[2], to: edge(above: order[0]))
        wait("\(order[2]) lifted above \(order[0])") { above(order[2], order[0]) }
        try shot("lift-between")
        let last = todos()[2]
        lift(last, to: row("Step2 folder").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
        wait("\(last) dropped into Step2 folder") { indent(last) > 10 }
        try shot("lift-into")
        lift(last, to: edge(above: "Step2 heading"))
        wait("\(last) back at the top level") { abs(indent(last)) < 5 }
        let now = todos()
        lift(now[2], to: row(now[0]).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
        wait("\(now[2]) nested under \(now[0])") { indent(now[2]) > 10 }
        try shot("lift-nest")
        lift(now[2], to: edge(above: "step2-notes.md"))
        wait("\(now[2]) back at the top level") { abs(indent(now[2])) < 5 }
    }

    func testLiftIntoGroup() throws {
        let folder = "\(self.folder)/Step2 lift"
        OriService.post("/directory/create", ["parentPath": self.folder, "name": "Step2 lift"])
        OriService.post("/todo/create", ["parentPath": folder, "title": "Lift ready", "status": "ready"])
        OriService.post("/todo/create", ["parentPath": folder, "title": "Lift backlog", "status": "backlog"])
        app.terminate()
        app.launchArguments = arguments(folder)
        app.launch()
        _ = row("Lift backlog")
        app.buttons["View Options"].tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Group By")).firstMatch.tap()
        app.buttons["Status"].firstMatch.tap()
        let ready = app.staticTexts["Ready"].firstMatch
        XCTAssertTrue(ready.waitForExistence(timeout: 10))
        lift("Lift backlog", to: row("Lift ready").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1)).withOffset(CGVector(dx: 0, dy: 6)))
        XCTAssertTrue(waitForLabel(glyph("Lift backlog"), "Ready"), "Lift backlog is \(glyph("Lift backlog").label)")
        try shot("lift-group")
    }

    /// Just above the row, between it and the one before.
    private func edge(above title: String) -> XCUICoordinate {
        row(title).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: -8))
    }

    /// Holds the row until its menu shows, then drags it to `point` and holds there long enough for a screenshot taken from outside the test.
    private func lift(_ title: String, to point: XCUICoordinate) {
        row(title).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1, thenDragTo: point, withVelocity: .slow, thenHoldForDuration: 2)
    }

    private func wait(_ what: String, _ holds: () -> Bool) {
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline, !holds() { usleep(300_000) }
        if !holds() { try? shot("arrange-failed") }
        let banner = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Could not")).firstMatch
        XCTAssertTrue(holds(), "\(what) \(banner.exists ? banner.label : "")")
    }

    private func above(_ first: String, _ second: String) -> Bool { row(first).frame.minY < row(second).frame.minY }
    private func indent(_ title: String) -> CGFloat { row(title).frame.minX - row("Step2 folder").frame.minX }

    /// The three todos from the top of the page down; the fixture's listing order is not the order they were made in.
    private func todos() -> [String] { ["Step2 todo A", "Step2 todo B", "Step2 todo C"].sorted { row($0).frame.minY < row($1).frame.minY } }

    /// In Select mode each row has a drag handle, which moves the row by the same placement rule as the lift.
    func testSelectionHandles() throws {
        let order = todos()
        app.buttons["View Options"].tap()
        app.buttons["Select"].tap()
        XCTAssertTrue(selected("0 Selected").waitForExistence(timeout: 10))
        let handles = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] %@", "reorder"))
        XCTAssertTrue(handles.firstMatch.waitForExistence(timeout: 10), "no drag handles")
        let midY = row(order[1]).frame.midY
        guard let handle = handles.allElementsBoundByIndex.first(where: { abs($0.frame.midY - midY) < 15 }) else { return XCTFail("no handle on \(order[1])") }
        handle.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.5, thenDragTo: edge(above: order[0]), withVelocity: .slow, thenHoldForDuration: 1)
        wait("\(order[1]) above \(order[0])") { above(order[1], order[0]) }
        try shot("select-handles")
    }

    /// Select section on a heading starts Select mode with the heading and what follows it, as the selection machine answers.
    func testSelectSection() throws {
        menu("Step2 heading")
        let entry = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Select section")).firstMatch
        if !entry.waitForExistence(timeout: 3) {
            app.buttons["More…"].tap()
            try shot("select-section-more")
        }
        XCTAssertTrue(entry.waitForExistence(timeout: 10), "no Select section")
        entry.tap()
        XCTAssertTrue(selected(" Selected").waitForExistence(timeout: 10), "Select section did not start Select mode")
        XCTAssertFalse(selected("0 Selected").exists, "Select section selected nothing")
        try shot("select-section")
    }

    func testSelection() throws {
        app.buttons["View Options"].tap()
        app.buttons["Select"].tap()
        try shot("selecting")
        XCTAssertTrue(selected("0 Selected").waitForExistence(timeout: 10))
        for title in ["Step2 todo A", "Step2 todo C"] {
            row(title).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
        XCTAssertTrue(selected("2 Selected").waitForExistence(timeout: 10))
        try shot("25-select")
        app.buttons["Select All"].tap()
        XCTAssertTrue(app.buttons["Select None"].waitForExistence(timeout: 10), "Select All left the button as it was")
        XCTAssertFalse(selected("2 Selected").exists, "Select All kept the two rows")
        app.buttons["Select None"].tap()
        XCTAssertTrue(selected("0 Selected").waitForExistence(timeout: 10))
        for title in ["Step2 todo A", "Step2 todo C"] {
            row(title).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
        XCTAssertTrue(selected("2 Selected").waitForExistence(timeout: 10))
        app.buttons["More"].tap()
        try shot("26-select-more")
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(waitForLabel(glyph("Step2 todo A"), "Scheduled"))
        XCTAssertTrue(waitForLabel(glyph("Step2 todo C"), "Scheduled"))
        try shot("select-scheduled")
        let done = app.buttons["Done"].firstMatch
        if done.waitForExistence(timeout: 3) { done.tap() }
        for title in ["Step2 todo A", "Step2 todo C"] {
            row(title).swipeRight()
            app.buttons["Today"].firstMatch.tap()
            XCTAssertTrue(waitForLabel(glyph(title), "Ready"))
        }
    }
}

private extension XCUIElement {
    func clearAndType(_ text: String) {
        tap()
        if let current = value as? String, !current.isEmpty {
            typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
        }
        typeText(text)
    }
}
