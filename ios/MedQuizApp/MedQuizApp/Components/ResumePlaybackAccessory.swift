import MedQuizCore
import SwiftUI

struct ResumePlaybackAccessory: View {
    @Environment(AppModel.self) private var appModel
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    var body: some View {
        if let target = appModel.activeResumeTarget {
            let tint = AppTheme.style(for: target.course.id).tint
            Button {
                appModel.openActiveResumeSession()
            } label: {
                if placement == .inline {
                    HStack(spacing: 8) {
                        Text(target.course.shortName)
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(tint)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(tint.opacity(0.16), in: Capsule())
                        Text(target.hasHistory ? "继续刷题" : "开始刷题")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "play.fill")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(tint)
                    }
                    .padding(.horizontal, 12)
                    .contentShape(Rectangle())
                } else {
                    HStack(spacing: 12) {
                        Text(target.course.shortName)
                            .font(.caption.weight(.bold))
                            .foregroundStyle(tint)
                            .frame(width: 34, height: 34)
                            .background(
                                tint.opacity(0.16),
                                in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                            )

                        VStack(alignment: .leading, spacing: 2) {
                            Text(target.chapterTitle)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            Text(subtitle(for: target))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }

                        Spacer(minLength: 6)

                        Image(systemName: "play.fill")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(tint)
                            .frame(width: 32, height: 32)
                    }
                    .padding(.horizontal, 14)
                    .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(target.hasHistory ? "继续上次刷题" : "开始刷题")，\(target.course.name)，\(target.chapterTitle)")
        }
    }

    private func subtitle(for target: ResumeBarTarget) -> String {
        if target.isContextual {
            return target.hasHistory ? "继续上次刷题 · 第 \(target.chapter) 章" : "开始本章刷题"
        }
        return "\(target.hasHistory ? "继续上次刷题" : "开始刷题") · \(target.course.name)"
    }
}
