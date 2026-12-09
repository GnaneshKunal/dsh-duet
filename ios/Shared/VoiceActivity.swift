import ActivityKit
import AppIntents
import Foundation

/// Voice mode as it shows on the Lock Screen and in the Dynamic Island.
struct VoiceAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// The web app's phase: listening, hearing, transcribing, thinking, speaking or paused.
        var phase: String
        var muted: Bool
    }

    /// Where the conversation is, for example "#gym".
    var channel: String
}

extension Notification.Name {
    static let duetHangUp = Notification.Name("duet.hangUp")
}

/// The "End" button on the Live Activity. It runs inside the app, which tells the page.
struct HangUpIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "End voice mode"

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: .duetHangUp, object: nil) }
        return .result()
    }
}
