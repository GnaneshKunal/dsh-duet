import SwiftUI
import WebKit

/// The Duet page, full screen.
struct WebScreen: UIViewRepresentable {
    let server: URL
    let model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(server: server, model: model) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.applicationNameForUserAgent = "DuetApp/1"
        configuration.userContentController.add(context.coordinator, name: "duet")
        // The page reads this to know it can keep the microphone on in the background.
        configuration.userContentController.addUserScript(WKUserScript(
            source: "window.duetNative = { version: 1, backgroundAudio: true, debug: \(FaultLog.on) };",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        let web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.isInspectable = true
        web.isOpaque = false
        web.backgroundColor = .systemBackground
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        context.coordinator.web = web
        web.load(URLRequest(url: model.signIn ?? server))
        let model = model
        Task { @MainActor in model.signIn = nil }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "duet")
        Task { await VoiceActivityController.shared.endAll() }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        private let server: URL
        private let model: AppModel
        weak var web: WKWebView?
        private var hangUp: NSObjectProtocol?

        init(server: URL, model: AppModel) {
            self.server = server
            self.model = model
            super.init()
            hangUp = NotificationCenter.default.addObserver(forName: .duetHangUp, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.web?.evaluateJavaScript("window.dispatchEvent(new Event('duet:hangup'))")
                }
            }
        }

        deinit { if let hangUp { NotificationCenter.default.removeObserver(hangUp) } }

        // MARK: Messages from the page

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == server.host,
                  let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            if type == "log" { FaultLog.write("page " + (body["text"] as? String ?? "")); return }
            guard type == "voice", let phase = body["phase"] as? String else { return }
            FaultLog.write("voice \(phase)")
            let channel = body["where"] as? String ?? "Duet"
            let muted = body["muted"] as? Bool ?? false
            Task {
                if phase == "ended" { await VoiceActivityController.shared.endAll() }
                else { await VoiceActivityController.shared.show(phase: phase, channel: channel, muted: muted) }
            }
        }

        // MARK: Navigation

        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return .cancel }
            let inside = url.host == server.host || scheme == "about" || scheme == "blob" || scheme == "data"
            if inside && action.targetFrame != nil { return .allow }
            // Other sites, and links that ask for a new window, open in the browser.
            if action.targetFrame == nil || action.targetFrame?.isMainFrame == true {
                if scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" {
                    await UIApplication.shared.open(url)
                }
                return .cancel
            }
            return .allow
        }

        func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
            // A bare "unauthorized" page has no way forward; go back to the address screen instead.
            if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
                model.problem = http.statusCode == 401 || http.statusCode == 403
                    ? "it asked to sign in. Paste the full sign-in link that dsh prints, with its token."
                    : "the server answered \(http.statusCode)."
                return .cancel
            }
            return .allow
        }

        func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
            // The sign-in link lands on the host's own page; go on to Duet.
            if let url = web.url, url.host == server.host, !url.path.hasPrefix("/duet") { web.load(URLRequest(url: server)) }
        }

        func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code == NSURLErrorCancelled { return }
            model.problem = error.localizedDescription
        }

        /// iOS may end the page's process while the app is in the background; without a reload it stays blank.
        func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
            FaultLog.write("page process ended")
            Task { await VoiceActivityController.shared.endAll() }
            web.reload()
        }

        // MARK: Permissions and dialogs

        func webView(_ web: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
            // iOS asks for the microphone once for the app; do not ask again for the page.
            decisionHandler(origin.host == server.host && type == .microphone ? .grant : .prompt)
        }

        func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
            await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume() })
                present(alert, from: web) { done.resume() }
            }
        }

        func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
            await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: false) })
                alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume(returning: true) })
                present(alert, from: web) { done.resume(returning: false) }
            }
        }

        private func present(_ alert: UIAlertController, from web: WKWebView, otherwise: () -> Void) {
            var top = web.window?.rootViewController
            while let next = top?.presentedViewController { top = next }
            if let top { top.present(alert, animated: true) } else { otherwise() }
        }
    }
}
