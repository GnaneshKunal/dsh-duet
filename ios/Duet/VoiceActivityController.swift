import ActivityKit
import Foundation

/// Keeps one Live Activity in step with voice mode in the page.
@MainActor
final class VoiceActivityController {
    static let shared = VoiceActivityController()

    private var activity: Activity<VoiceAttributes>?

    func show(phase: String, channel: String, muted: Bool) async {
        let state = VoiceAttributes.ContentState(phase: phase, muted: muted)
        if let activity, activity.attributes.channel == channel, activity.activityState == .active {
            await activity.update(ActivityContent(state: state, staleDate: nil))
            return
        }
        await endAll()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        do {
            activity = try Activity.request(
                attributes: VoiceAttributes(channel: channel),
                content: ActivityContent(state: state, staleDate: nil)
            )
        } catch {
            NSLog("Duet: could not start the Live Activity: \(error.localizedDescription)")
        }
    }

    /// Also clears activities left by an earlier run of the app.
    func endAll() async {
        activity = nil
        for old in Activity<VoiceAttributes>.activities {
            await old.end(nil, dismissalPolicy: .immediate)
        }
    }
}
