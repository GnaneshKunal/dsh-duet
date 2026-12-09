import XCTest

/// Drives the app on a real phone: voice mode on screen, on the Home Screen, or locked.
/// Something outside the test (a person, or a computer's speaker) talks to the phone
/// during each wait; whoever runs it checks the conversation for what was heard.
///
/// Run with `TEST_RUNNER_DUET_LINK=<sign-in link> xcodebuild test ...`.
final class BackgroundVoiceTests: XCTestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    private func mark(_ stage: String) { NSLog("DUET-STAGE \(stage)") }

    private func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testVoiceKeepsGoingInBackground() throws {
        let link = try XCTUnwrap(ProcessInfo.processInfo.environment["DUET_LINK"], "set TEST_RUNNER_DUET_LINK")
        let wait = TimeInterval(ProcessInfo.processInfo.environment["DUET_WAIT"] ?? "") ?? 45

        let app = XCUIApplication()
        app.launchArguments = ["-server", link, "-duetDebug", "YES"]
        app.launch()

        let voice = app.buttons["Voice mode"]
        XCTAssertTrue(voice.waitForExistence(timeout: 30), "the Duet page did not load")
        voice.tap()
        // A notification banner can swallow the tap; try once more.
        if !app.buttons["End voice mode"].waitForExistence(timeout: 4), voice.exists { voice.tap() }

        // The one-time microphone question, from iOS.
        let allow = NSPredicate(format: "label IN {'Allow', 'OK'}")
        for owner in [springboard, app] {
            let button = owner.alerts.buttons.matching(allow).firstMatch
            if button.waitForExistence(timeout: 3) { button.tap() }
        }
        XCTAssertFalse(app.alerts.firstMatch.exists, "a question is still on screen")
        XCTAssertTrue(app.staticTexts["Say something"].waitForExistence(timeout: 20), "voice mode did not start listening")
        snap("1-voice-mode")

        // One stage per run: DUET_STAGE is front, home or locked.
        let stage = ProcessInfo.processInfo.environment["DUET_STAGE"] ?? "home"
        if stage == "home" || stage == "locked" { XCUIDevice.shared.press(.home); sleep(1) }
        if stage == "locked" { XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton")); sleep(1) }
        mark("go \(stage)")
        sleep(UInt32(wait))
        snap("2-\(stage)")
        mark("done")
    }
}
