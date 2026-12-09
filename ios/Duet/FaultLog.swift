import UIKit

/// A plain text record of what voice mode did, kept only when the app is started
/// with `-duetDebug YES`. It lands in the app's Documents folder as `fault.log`.
enum FaultLog {
    static let on = UserDefaults.standard.bool(forKey: "duetDebug")

    private static let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("fault.log")
    private static let clock: DateFormatter = {
        let format = DateFormatter()
        format.dateFormat = "HH:mm:ss.SSS"
        return format
    }()
    private static var observers: [NSObjectProtocol] = []

    @MainActor
    static func start() {
        guard on else { return }
        try? "".write(to: file, atomically: true, encoding: .utf8)
        let events: [(Notification.Name, String)] = [
            (UIApplication.didEnterBackgroundNotification, "app in background"),
            (UIApplication.willEnterForegroundNotification, "app coming back"),
            (UIApplication.willResignActiveNotification, "app not active"),
            (UIApplication.didBecomeActiveNotification, "app active"),
        ]
        for (name, text) in events {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in write(text) })
        }
        write("started")
    }

    static func write(_ text: String) {
        guard on, let line = "\(clock.string(from: Date())) \(text)\n".data(using: .utf8) else { return }
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: line)
        }
    }
}
