import AppKit
import SwiftUI

/// Minimal icon-driven desktop action strip aligned directly under the 740pt reading column.
/// Navigation shortcuts are handled by `StudyWindow`'s focus-safe NSEvent monitor so bare arrow keys never hijack text inputs.
struct StudyControls: View {
    let session: MacStudySession
    let marked: Bool
    let hasNote: Bool
    let fuzzy: Bool
    let canGoBack: Bool
    let canGoForward: Bool
    let openTool: (RightInspectorTab) -> Void

    var body: some View {
        HStack(spacing: 8) {
            // Left group: compact icon-only contextual actions
            switch session {
            case .quiz(let vm):
                HStack(spacing: 3) {
                    StripIconButton(
                        symbol: marked ? "bookmark.fill" : "bookmark",
                        active: marked,
                        activeColor: ClinicalTheme.bookmarkColor,
                        tip: marked ? "取消收藏 (F)" : "收藏本题 (F)",
                        label: "收藏"
                    ) {
                        if let q = vm.currentQuestion { vm.toggleBookmark(for: q) }
                    }

                    StripIconButton(
                        symbol: fuzzy ? "questionmark.circle.fill" : "questionmark.circle",
                        active: fuzzy,
                        activeColor: ClinicalTheme.fuzzyColor,
                        tip: "标记模糊 (M)",
                        label: "模糊"
                    ) {
                        if let q = vm.currentQuestion { vm.markFuzzy(for: q) }
                    }

                    StripIconButton(
                        symbol: hasNote ? "note.text" : "square.and.pencil",
                        active: hasNote,
                        activeColor: ClinicalTheme.accentColor,
                        tip: "笔记与标签 (N)",
                        label: "笔记"
                    ) {
                        openTool(.note)
                    }

                    if let q = vm.currentQuestion {
                        MoreQuizActionsMenu(
                            outOfScope: vm.record(for: q.id).outOfScope,
                            onToggleOutOfScope: { vm.toggleOutOfScope(for: q) },
                            onReset: { vm.resetAnswer(for: q) }
                        )
                    }
                }

            case .exam(let vm):
                StripIconButton(
                    symbol: marked ? "flag.fill" : "flag",
                    active: marked,
                    activeColor: ClinicalTheme.bookmarkColor,
                    tip: marked ? "取消待查标记 (F)" : "标记待查 (F)",
                    label: "标记待查"
                ) {
                    if let q = vm.currentQuestion { vm.toggleFlag(for: q) }
                }
            }

            Spacer(minLength: 12)

            // Right group: icon-only Previous + anchored Next button
            HStack(spacing: 6) {
                Button {
                    if session.index > 0 { session.jump(session.questions[session.index - 1].id) }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 11.5, weight: .semibold))
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(IconGhostButtonStyle())
                .disabled(!canGoBack)
                .help("上一题 (←)")
                .accessibilityLabel("上一题")

                Button {
                    if session.index + 1 < session.questions.count {
                        session.jump(session.questions[session.index + 1].id)
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text("下一题")
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                    }
                }
                .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
                .disabled(!canGoForward)
                .help("下一题 (→)")
            }
        }
        .frame(maxWidth: ClinicalTheme.readingMaxWidth)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 32)
        .frame(maxHeight: .infinity)
    }
}

private struct IconGhostButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        BodyView(configuration: configuration)
    }

    private struct BodyView: View {
        let configuration: Configuration
        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovering = false

        var body: some View {
            configuration.label
                .foregroundStyle(isHovering && isEnabled ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor)
                .background(isHovering && isEnabled ? ClinicalTheme.hoverColor : .clear, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                .opacity(isEnabled ? (configuration.isPressed ? 0.78 : 1.0) : 0.38)
                .onHover { isHovering = $0 }
                .animation(.easeOut(duration: 0.10), value: isHovering)
        }
    }
}

private struct StripIconButton: View {
    let symbol: String
    let active: Bool
    let activeColor: Color
    let tip: String
    let label: String
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: active ? .semibold : .regular))
                .frame(width: 28, height: 28)
                .foregroundStyle(active ? activeColor : (isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor))
                .background(
                    active ? activeColor.opacity(0.11) : (isHovering ? ClinicalTheme.hoverColor : .clear),
                    in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
        .animation(.easeOut(duration: 0.10), value: isHovering)
        .help(tip)
        .accessibilityLabel(label)
    }
}

private struct MoreQuizActionsMenu: View {
    let outOfScope: Bool
    let onToggleOutOfScope: () -> Void
    let onReset: () -> Void
    @State private var isHovering = false

    var body: some View {
        Menu {
            Button(outOfScope ? "取消超纲标记" : "标记为超纲", action: onToggleOutOfScope)
            Button("重做本题", action: onReset)
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor)
                .frame(width: 28, height: 28)
                .background(
                    isHovering ? ClinicalTheme.hoverColor : .clear,
                    in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                )
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .onHover { isHovering = $0 }
        .help("更多操作")
        .accessibilityLabel("更多操作")
    }
}
