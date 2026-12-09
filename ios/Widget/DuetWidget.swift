import ActivityKit
import SwiftUI
import WidgetKit

@main
struct DuetWidgets: WidgetBundle {
    var body: some Widget { VoiceLiveActivity() }
}

private let amber = Color(red: 0.886, green: 0.627, blue: 0.247)

private extension VoiceAttributes.ContentState {
    var label: String {
        if muted && (phase == "listening" || phase == "hearing") { return "Muted" }
        switch phase {
        case "hearing": return "Listening"
        case "transcribing": return "Got it"
        case "thinking": return "Thinking"
        case "speaking": return "Speaking"
        case "paused": return "Paused"
        default: return "Listening"
        }
    }

    var symbol: String {
        if muted && (phase == "listening" || phase == "hearing") { return "mic.slash.fill" }
        switch phase {
        case "hearing": return "waveform"
        case "transcribing", "thinking": return "ellipsis"
        case "speaking": return "speaker.wave.2.fill"
        case "paused": return "pause.fill"
        default: return "mic.fill"
        }
    }

    var tint: Color {
        switch phase {
        case "hearing", "speaking": return amber
        case "paused": return .secondary
        default: return .primary
        }
    }
}

private struct EndButton: View {
    var body: some View {
        Button(intent: HangUpIntent()) {
            Image(systemName: "xmark")
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 36, height: 36)
                .background(Color.red.opacity(0.9), in: Circle())
                .foregroundStyle(.white)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("End voice mode")
    }
}

struct VoiceLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VoiceAttributes.self) { context in
            HStack(spacing: 12) {
                Image(systemName: context.state.symbol)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(context.state.tint)
                    .frame(width: 32)
                    .contentTransition(.symbolEffect(.replace))
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.label).font(.headline)
                    Text(context.attributes.channel).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                EndButton()
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: context.state.symbol)
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(context.state.tint)
                        .frame(maxHeight: .infinity)
                        .padding(.leading, 6)
                        .contentTransition(.symbolEffect(.replace))
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 2) {
                        Text(context.state.label).font(.headline)
                        Text(context.attributes.channel).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    EndButton().frame(maxHeight: .infinity)
                }
            } compactLeading: {
                Image(systemName: context.state.symbol)
                    .foregroundStyle(context.state.tint)
                    .contentTransition(.symbolEffect(.replace))
            } compactTrailing: {
                Text(context.state.label).font(.caption2.weight(.medium)).foregroundStyle(.secondary)
            } minimal: {
                Image(systemName: context.state.symbol).foregroundStyle(context.state.tint)
            }
            .keylineTint(amber)
        }
    }
}
