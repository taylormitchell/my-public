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

    /// Edit text in a text row's long-press actions edits it in place; a tap opens it.
    private func editText(_ row: XCUIElement, line: UInt = #line) {
        row.press(forDuration: 1.2)
        tap("Edit text", line: line)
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
        // A typed prefix turns only a text draft; the todo's continuation is a todo draft, so the folder starts afresh.
        app.buttons["Done"].tap()
        tap("new-item")
        typeInDraft("> ", then: "Created folder")
        try shot("02-composing")
        app.buttons["Done"].tap()
        wait(app.buttons["Created folder"], "folder row")
        try shot("03-created")
    }

    /// A todo typed on Today lands in the Todos destination and shows as one of Today's results (QRY-14). From the first key
    /// through Return, Return on the empty continuation (which ends composing, PA-08) and the settled list, the todo is one row
    /// in the app's frame log (`FrameLog`): the draft's id is drawn in every frame from its first, with its title, and the
    /// created todo's row keeps it (ORI-217); no other row is added, and no row vanishes and comes back. Writes wait 2 s to
    /// widen the window.
    func testCreateFromTodayDoesNotFlicker() throws {
        launch(open: "views/today", arguments: ["-oriWriteDelay", "2"])
        wait(app.buttons["glyph-Water the plants"], "Today's rows")
        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        field.typeText("Flicker check\n")
        let continuation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
        XCTAssertEqual(XCTWaiter().wait(for: [continuation], timeout: 20), .completed, "the continuation did not take focus")
        field.typeText("\n")
        wait(app.buttons["glyph-Flicker check"], "the created todo's row", timeout: 30)
        sleep(2)

        let frames = try frameLog("views/today")
        let report = frames.map { "\($0.frame): \(zip($0.keys, $0.labels).map { "\($0)=\($1)" }.joined(separator: ", "))" }.joined(separator: "\n")
        let pending = Set(frames.flatMap(\.pending))
        XCTAssertEqual(pending.count, 1, "one submitted draft\n\(report)")
        guard let id = pending.first, let first = frames.first(where: { $0.keys.contains(id) }), let last = frames.last else { return XCTFail("no frames\n\(report)") }
        XCTAssertEqual(last.keys, first.keys, "the created todo is drawn as its draft's row and nothing else is added\n\(report)")
        assertSteady(frames, report)
        for frame in frames.drop(while: { !$0.pending.contains(id) }) {
            XCTAssertEqual(frame.label(id), "Flicker check", "the todo's row at frame \(frame.frame)\n\(report)")
        }
    }

    /// Leaving a text item's editor shows the new text from the frame the editor closes; the old text never comes back while
    /// the write and reload run (EDT-04, ORI-217). Writes wait 2 s to widen the window.
    func testEditExitDoesNotFlicker() throws {
        let folder = OriService.post("/directory/create", ["title": "Edit exit", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["Edited text"], "position": "top"])
        launch(open: folder, arguments: ["-oriWriteDelay", "2"])
        let text = app.staticTexts["Edited text"].firstMatch
        wait(text, "the folder's text")
        editText(text)
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        editor.typeText(" again")
        app.buttons["Done"].tap()
        wait(app.staticTexts["Edited text again"], "the edited text", timeout: 30)
        sleep(4)

        let frames = try frameLog(folder)
        let report = frames.map { "\($0.frame): \($0.labels.joined(separator: ", "))" }.joined(separator: "\n")
        guard let edited = frames.firstIndex(where: { $0.labels.contains("Edited text again") }) else { return XCTFail("the edit never showed\n\(report)") }
        for frame in frames[edited...] {
            XCTAssertTrue(frame.labels.contains("Edited text again") && !frame.labels.contains("Edited text"), "frame \(frame.frame) after the editor closed\n\(report)")
        }
        assertSteady(frames, report)
    }

    /// `/` and a type on a blank text item hand its row to a draft that replaces it (NEW-05): the blank text vanishes once, the
    /// draft's row shows the new todo from the first frame it is submitted until the reload lists it, and nothing comes back.
    /// Writes wait 2 s to widen the window.
    func testReplaceBlankDoesNotFlicker() throws {
        let folder = OriService.post("/directory/create", ["title": "Replace blank", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["", "Kept after blank"], "position": "top"])
        launch(open: folder, arguments: ["-oriWriteDelay", "2"])
        let blank = app.staticTexts["Blank text item"].firstMatch
        wait(blank, "the blank text")
        editText(blank)
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        editor.typeText("/")
        wait(app.buttons["slash-Todo"], "the type menu on a blank text")
        app.buttons["slash-Todo"].tap()
        let field = app.textFields["draft-field"]
        wait(field, "the replacement's draft field")
        XCTAssertFalse(app.staticTexts["Blank text item"].exists, "the blank text stayed beside its replacement")
        field.typeText("Replaced once\n")
        wait(app.buttons["glyph-Replaced once"], "the todo that replaced the blank text", timeout: 30)
        sleep(4)

        let frames = try frameLog(folder)
        let report = frames.map { "\($0.frame): \(zip($0.keys, $0.labels).map { "\($0)=\($1)" }.joined(separator: ", "))" }.joined(separator: "\n")
        let pending = Set(frames.flatMap(\.pending))
        XCTAssertEqual(pending.count, 1, "one submitted draft\n\(report)")
        guard let id = pending.first else { return XCTFail("no submitted draft\n\(report)") }
        for frame in frames.drop(while: { !$0.pending.contains(id) }) {
            XCTAssertEqual(frame.label(id), "Replaced once", "the todo's row at frame \(frame.frame)\n\(report)")
            XCTAssertTrue(frame.labels.contains("Kept after blank"), "frame \(frame.frame) lost the other text\n\(report)")
        }
        assertSteady(frames, report)
    }

    /// Backspace in an empty typed draft (BLK-05) gives back the prefix that made it a todo.
    func testBackspaceInEmptyDraft() throws {
        launch(open: folder)
        wait(app.buttons["Step4 todo"].firstMatch, "folder rows")
        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        typeInDraft("[] ", then: "")
        let todo = XCTNSPredicateExpectation(predicate: NSPredicate(format: "placeholderValue == 'New Todo'"), object: field)
        XCTAssertEqual(XCTWaiter().wait(for: [todo], timeout: 10), .completed, "the draft did not become a todo")
        field.typeText(XCUIKeyboardKey.delete.rawValue)
        let text = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value BEGINSWITH '[]'"), object: field)
        XCTAssertEqual(XCTWaiter().wait(for: [text], timeout: 10), .completed, "Backspace did not turn the todo draft back into text with its prefix")
    }

    /// A dismissed link chooser on a blank text goes back to editing it (NEW-05).
    func testDismissedLinkChooserKeepsBlankText() throws {
        continueAfterFailure = false
        let folder = OriService.post("/directory/create", ["title": "Link blank", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["", "Kept for link"], "position": "top"])
        launch(open: folder)
        let blank = app.staticTexts["Blank text item"].firstMatch
        wait(blank, "the blank text")
        editText(blank)
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        editor.typeText("/link")
        wait(app.buttons["slash-Link to item"], "the link option")
        app.buttons["slash-Link to item"].tap()
        let chooser = app.navigationBars["Link to Item"]
        wait(chooser, "the item chooser")
        app.buttons["Cancel"].tap()
        wait(app.textFields["text-editor"], "the blank text edited again")
        XCTAssertFalse(app.textFields["draft-field"].exists, "the replacement draft stayed")
        XCTAssertTrue(waitForFocus(app.textFields["text-editor"]), "the blank text took no focus")
    }

    /// Backspace in a staged replacement goes back to editing the blank text item it would have replaced (NEW-05).
    func testBackspaceInReplacementEditsBlankText() throws {
        continueAfterFailure = false
        let folder = OriService.post("/directory/create", ["title": "Backspace blank", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["", "Kept for backspace"], "position": "top"])
        launch(open: folder)
        let blank = app.staticTexts["Blank text item"].firstMatch
        wait(blank, "the blank text")
        editText(blank)
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        editor.typeText("/")
        wait(app.buttons["slash-Todo"], "the type menu on a blank text")
        app.buttons["slash-Todo"].tap()
        let field = app.textFields["draft-field"]
        wait(field, "the replacement's draft field")
        XCTAssertTrue(waitForFocus(field), "the replacement took no focus")
        field.typeText(XCUIKeyboardKey.delete.rawValue)
        wait(app.textFields["text-editor"], "the blank text edited again")
        XCTAssertFalse(app.textFields["draft-field"].exists, "the replacement draft stayed")
        XCTAssertTrue(waitForFocus(app.textFields["text-editor"]), "the blank text took no focus")
        app.textFields["text-editor"].typeText("Typed back")
        app.buttons["Done"].firstMatch.tap()
        wait(app.staticTexts["Typed back"], "the text typed into the blank text")
        XCTAssertTrue(app.staticTexts["Kept for backspace"].exists)
    }

    private func waitForFocus(_ element: XCUIElement) -> Bool {
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: element)
        return XCTWaiter().wait(for: [focused], timeout: 10) == .completed
    }

    /// Lines pasted into an empty draft become one text item each (BLK-13).
    func testPasteLinesIntoDraft() throws {
        let folder = OriService.post("/directory/create", ["title": "Paste lines", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["Kept for paste"], "position": "top"])
        launch(open: folder)
        wait(app.staticTexts["Kept for paste"], "the folder's text")
        tap("new-item")
        let field = app.textFields["draft-field"]
        wait(field, "draft field")
        UIPasteboard.general.string = "Pasted one\nPasted two"
        field.press(forDuration: 1)
        let paste = app.menuItems["Paste"]
        wait(paste, "the Paste menu item")
        paste.tap()
        if app.alerts.buttons["Allow Paste"].waitForExistence(timeout: 3) { app.alerts.buttons["Allow Paste"].tap() }
        wait(app.staticTexts["Pasted one"], "the first pasted line", timeout: 30)
        wait(app.staticTexts["Pasted two"], "the second pasted line", timeout: 30)
    }

    /// Edit Text on a heading and Turn into heading on a text item, from their row menus, show the new text at once and save it (EDT-04).
    func testEditTextAndTurnIntoHeading() throws {
        let folder = OriService.post("/directory/create", ["title": "Edit text menu", "parentPath": "ios-test"]).json["path"] as? String ?? ""
        OriService.post("/file/create-many", ["parentPath": folder, "texts": ["# Old heading", "Plain line"], "position": "top"])
        launch(open: folder)
        let run = { (command: String, label: String) -> XCUIElement in
            let row = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
            self.wait(row, label)
            row.press(forDuration: 1.2)
            if !self.app.buttons[command].firstMatch.waitForExistence(timeout: 5) {
                self.tap("More…")
                let search = self.app.searchFields["Search Commands"]
                self.wait(search, "the command search")
                search.tap()
                search.typeText(command)
            }
            return self.app.buttons[command].firstMatch
        }
        let edit = run("Edit text", "Old heading")
        wait(edit, "Edit text")
        edit.tap()
        let field = app.textFields["text-editor"]
        wait(field, "the heading's editor")
        XCTAssertTrue(waitForFocus(field), "the heading's editor took no focus")
        field.typeText(" renamed")
        app.buttons["Done"].tap()
        wait(app.buttons["Old heading renamed"], "the edited heading", timeout: 30)

        let turn = run("Turn into heading", "Plain line")
        wait(turn, "Turn into heading")
        turn.tap()
        wait(app.buttons["Plain line"].firstMatch, "the turned heading", timeout: 30)
        wait(run("Turn into text", "Plain line"), "Turn into text on the heading it became")
    }

    private struct Frame {
        let frame: Int
        let keys: [String]
        let pending: [String]
        let labels: [String]

        func label(_ key: String) -> String? { keys.firstIndex(of: key).map { labels[$0] } }
    }

    /// The frames `FrameLog` recorded for `page`: the last line of each frame, which is what it drew.
    private func frameLog(_ page: String) throws -> [Frame] {
        let log = try String(contentsOfFile: ProcessInfo.processInfo.environment["ORI_TEST_DIR"]! + "/frames.log", encoding: .utf8)
        var frames: [Frame] = []
        for line in log.split(separator: "\n") {
            let fields = line.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
            guard fields.count == 6, fields[1] == page, let number = Int(fields[0]) else { continue }
            let frame = Frame(frame: number, keys: fields[2].split(separator: ",").map(String.init), pending: fields[3].split(separator: ",").map(String.init), labels: fields[5].split(separator: "\u{1F}", omittingEmptySubsequences: false).map(String.init))
            if frames.last?.frame == number { frames[frames.count - 1] = frame } else { frames.append(frame) }
        }
        return frames
    }

    /// No row vanishes and comes back.
    private func assertSteady(_ frames: [Frame], _ report: String, line: UInt = #line) {
        for key in Set(frames.flatMap(\.keys)) {
            let at = frames.indices.filter { frames[$0].keys.contains(key) }
            XCTAssertTrue(zip(at, at.dropFirst()).allSatisfy { $1 == $0 + 1 }, "\(key) vanished and came back\n\(report)", line: line)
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
        editText(blank)
        let editor = app.textFields["text-editor"]
        wait(editor, "the text editor")
        wait(app.buttons["Done"], "the keyboard bar's Done while editing a text")
        try shot("12-text-keyboard-bar")
        editor.typeText("/")
        wait(app.buttons["slash-Todo"], "the type menu on a blank text")
        app.buttons["slash-Todo"].tap()
        wait(field, "the replacement's draft field")
        field.typeText("Replaced blank\n")
        wait(app.buttons["glyph-Replaced blank"], "the todo that replaced the blank text", timeout: 30)
        XCTAssertFalse(app.staticTexts["Blank text item"].exists, "the blank text stayed")

        editText(app.staticTexts["Kept text"])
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
        try shot("05-quick-note")
    }

    /// What is typed in a quick note is kept when the app is ended, whether it went to the background first or was killed where it stood.
    func testQuickNoteOutlivesTheApp() throws {
        for (text, background) in [("Kept after leaving for another app", true), ("Kept after the app was killed", false)] {
            launch()
            tap("new-item")
            let editor = app.textViews["file-editor"]
            wait(editor, "editor")
            let name = app.navigationBars.firstMatch.identifier
            let files = FileManager.default.enumerator(atPath: OriService.replica.path)
            let path = try XCTUnwrap(files?.compactMap { $0 as? String }.first { ($0 as NSString).lastPathComponent == name }, "no file for \(name)")
            let note = OriService.replica.appendingPathComponent(path)
            editor.tap()
            editor.typeText(text)
            if background {
                XCUIDevice.shared.press(.home)
                sleep(5)
            }
            app.terminate()
            XCTAssertEqual(try String(contentsOf: note, encoding: .utf8), background ? text : "")
            launch(open: path)
            expectation(for: NSPredicate { _, _ in (try? String(contentsOf: note, encoding: .utf8)) == text }, evaluatedWith: nil)
            waitForExpectations(timeout: 30)
            app.terminate()
            launch(open: path)
            tap("Edit")
            wait(editor, "editor")
            XCTAssertEqual(editor.value as? String, text)
            app.terminate()
        }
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

    /// A menu that has to scroll keeps its place when the page under it changes, so the finger still meets its item.
    func testMenuKeepsItsPlaceThroughAChange() throws {
        launch(open: folder)
        tap("View Options")
        let save = app.buttons["Save View as Query…"].firstMatch
        wait(save, "menu")
        sleep(1)
        let screen = app.coordinate(withNormalizedOffset: .zero)
        let from = app.buttons["Filter…"].firstMatch.frame
        screen.withOffset(CGVector(dx: from.midX, dy: from.midY)).press(forDuration: 0.05, thenDragTo: screen.withOffset(CGVector(dx: from.midX, dy: from.midY - 250)), withVelocity: .slow, thenHoldForDuration: 0.3)
        sleep(1)
        let finger = screen.withOffset(CGVector(dx: save.frame.midX, dy: save.frame.midY))
        OriService.post("/todo/create", ["title": "Step4 arrived", "parentPath": folder])
        let arrived = OriService.replica.appendingPathComponent("\(folder)/step4-arrived")
        expectation(for: NSPredicate { _, _ in FileManager.default.fileExists(atPath: arrived.path) }, evaluatedWith: nil)
        waitForExpectations(timeout: 60)
        sleep(3)
        finger.tap()
        wait(app.textFields["query-name"], "Save View as Query sheet: the menu moved under the finger", timeout: 10)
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

    /// A file saves itself: the page shows what was typed after each Done, a change from another device joins the typing, and one that arrives while the page is open is drawn.
    func testFileSavesItself() throws {
        let path = "\(folder)/step4-notes.md"
        let file = OriService.replica.appendingPathComponent(path)
        let holds = { (text: String, line: UInt) in
            let deadline = Date().addingTimeInterval(40)
            while (try? String(contentsOf: file, encoding: .utf8))?.contains(text) != true, Date() < deadline { usleep(200_000) }
            XCTAssertTrue((try? String(contentsOf: file, encoding: .utf8))?.contains(text) == true, "the file does not hold \(text)", line: line)
        }
        let rendered = { (text: String) in self.app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
        launch(open: folder)
        tap("step4-notes.md")
        let editor = app.textViews["file-editor"]
        for text in ["Edited from iOS", "Edited again"] {
            tap("Edit")
            wait(editor, "editor")
            XCTAssertFalse(app.buttons["Save"].exists)
            editor.tap()
            editor.typeText("\n\n\(text)")
            tap("Done")
            wait(rendered(text), "\(text) in the rendered file", timeout: 5)
            holds(text, #line)
        }
        try shot("21-markdown-saved")

        tap("Edit")
        wait(editor, "editor")
        editor.tap()
        editor.typeText("\n\nTyped and left alone")
        holds("Typed and left alone", #line)
        XCTAssertTrue(editor.exists)
        // The first read syncs the other device after it answers.
        let onHost = {
            sleep(8)
            OriService.post("/fs/read", ["path": path])
            return OriService.post("/fs/read", ["path": path]).json["content"] as? String ?? ""
        }
        let host = onHost()
        XCTAssertTrue(host.contains("Typed and left alone"), "the save did not reach the other device")
        editor.typeText(" but not for long")
        OriService.post("/fs/write", ["path": path, "content": "From the other device\n\n" + host])
        holds("From the other device", #line)
        holds("Typed and left alone but not for long", #line)
        XCTAssertTrue((editor.value as? String)?.contains("From the other device") == true)
        try shot("22-markdown-merged")
        tap("Done")
        wait(rendered("From the other device"), "the other device's text", timeout: 5)

        OriService.post("/fs/write", ["path": path, "content": "Drawn while open\n\n" + onHost()])
        wait(rendered("Drawn while open"), "a change to the open page")
    }

    /// Back needs no question: what was typed is saved on the way out.
    func testLeavingAFileSavesIt() throws {
        let path = "\(folder)/step4-notes.md"
        launch(open: folder)
        tap("step4-notes.md")
        tap("Edit")
        let editor = app.textViews["file-editor"]
        wait(editor, "editor")
        editor.tap()
        editor.typeText("\n\nSaved by going back")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(editor.waitForNonExistence(timeout: 10))
        sleep(1)
        XCTAssertTrue(try String(contentsOf: OriService.replica.appendingPathComponent(path), encoding: .utf8).contains("Saved by going back"))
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
