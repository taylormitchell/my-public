import XCTest

/// Screenshots of mockup states that need a gesture (menus, swipes), written as PNGs to $MOCKUP_OUT (default /tmp/m). Run with `TEST_RUNNER_MOCKUP_OUT=/tmp/m xcodebuild test -only-testing:OriUITests ...`.
final class MockupCaptures: XCTestCase {
    func testCaptures() throws {
        let environment = ProcessInfo.processInfo.environment
        let out = environment["MOCKUP_OUT"] ?? "/tmp/m"
        let only = environment["MOCKUP_ONLY"].map { Set($0.split(separator: ",").map(String.init)) }
        let shots: [(name: String, mockup: String, dark: Bool, act: (XCUIApplication) -> Void)] = [
            ("menu-todo", "folder", false, { $0.staticTexts["Fix door on spare room"].press(forDuration: 1.2) }),
            ("menu-heading", "folder", false, { $0.staticTexts["Reference"].press(forDuration: 1.2) }),
            ("swipe", "folder", false, { $0.staticTexts["Fix drawer under sink"].swipeLeft() }),
            ("status", "todo", false, { $0.buttons["glyph-Try Claude Max"].press(forDuration: 1.2) }),
            ("new-menu", "folder", false, { $0.buttons["New Item"].press(forDuration: 1.2) }),
            ("select-more", "select", false, { $0.buttons["More"].firstMatch.tap() }),
            ("view-options", "folder", false, { $0.buttons["View Options"].tap() }),
            ("group-by", "today", false, { app in
                app.buttons["View Options"].tap()
                sleep(1)
                app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Group By'")).firstMatch.tap()
            }),
            ("comment-menu", "comments", false, { $0.staticTexts["Default model is Sonnet"].press(forDuration: 1.2) }),
        ]
        for shot in shots where only?.contains(shot.name) ?? true {
            let app = XCUIApplication()
            app.launchArguments = ["-mockup", shot.mockup, "-mockupDark", shot.dark ? "YES" : "NO"]
            app.launch()
            sleep(2)
            shot.act(app)
            sleep(2)
            try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(shot.name).png"))
            app.terminate()
        }
    }
}
