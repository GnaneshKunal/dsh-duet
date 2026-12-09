import SwiftUI

@main
struct DuetApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            Group {
                if let server = model.server, model.problem == nil {
                    WebScreen(server: server, model: model).ignoresSafeArea()
                } else {
                    SetupScreen(model: model)
                }
            }
            .task {
                FaultLog.start()
                await VoiceActivityController.shared.endAll()
                #if DEBUG
                // `-demoVoice speaking` shows the Live Activity without a page, to check its layout.
                if let phase = UserDefaults.standard.string(forKey: "demoVoice") {
                    await VoiceActivityController.shared.show(phase: phase, channel: "#demo", muted: false)
                }
                #endif
            }
        }
    }
}

/// Which Duet the app opens, and what went wrong the last time it tried.
@MainActor
final class AppModel: ObservableObject {
    private static let key = "server"

    /// The Duet page.
    @Published var server: URL?
    /// dsh's sign-in link, opened once before the page; it sets the cookie and is not kept.
    @Published var signIn: URL?
    @Published var problem: String?

    init() {
        if let saved = UserDefaults.standard.string(forKey: AppModel.key) { _ = connect(to: saved) }
    }

    /// Accepts the code Duet shows under "Phone access" (a link that also signs in),
    /// dsh's own sign-in link, or a plain address like "host/duet".
    func connect(to text: String) -> Bool {
        var value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { return false }
        if !value.contains("://") { value = "https://" + value }
        guard var parts = URLComponents(string: value), let host = parts.host, !host.isEmpty,
              parts.scheme == "https" || parts.scheme == "http" else { return false }
        let carriesCode = parts.queryItems?.contains { $0.name == "token" } == true || !(parts.fragment ?? "").isEmpty
        let entry = carriesCode ? parts.url : nil
        parts.query = nil
        parts.fragment = nil
        parts.path = "/duet/"
        guard let url = parts.url else { return false }
        UserDefaults.standard.set(url.absoluteString, forKey: AppModel.key)
        problem = nil
        signIn = entry
        server = url
        return true
    }

    func retry() { problem = nil }
}
