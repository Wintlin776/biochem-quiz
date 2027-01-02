import MedQuizCore
import SwiftUI

/// Pure iOS 27 native design system — intentionally decoupled from the Web CSS palette.
/// Uses semantic system backgrounds, Liquid Glass surfaces, and icon-free typographic course accents.
enum AppTheme {
    static let brandTint = Color.indigo
    static let correctColor = Color.green
    static let wrongColor = Color.red
    static let fuzzyColor = Color.orange
    static let bookmarkColor = Color.yellow

    struct CourseVisualStyle {
        let tint: Color
        let tagline: String
    }

    static func style(for courseID: CourseID) -> CourseVisualStyle {
        switch courseID {
        case .biochem:
            CourseVisualStyle(
                tint: .teal,
                tagline: "代谢 · 分子生物学"
            )
        case .histology:
            CourseVisualStyle(
                tint: .purple,
                tagline: "组织学 · 胚胎学"
            )
        case .immunology:
            CourseVisualStyle(
                tint: .orange,
                tagline: "章节习题 · 综合模拟"
            )
        case .anatomy:
            CourseVisualStyle(
                tint: .blue,
                tagline: "局部解剖 · 临床病例"
            )
        case .mayuan:
            CourseVisualStyle(
                tint: .pink,
                tagline: "导论至第七章 · 历年真题"
            )
        }
    }
}

extension View {
    func nativeGlassPill(interactive: Bool = false) -> some View {
        self.glassEffect(
            interactive ? .regular.interactive() : .regular,
            in: Capsule()
        )
    }

    func nativeGlassCard(cornerRadius: CGFloat = 20) -> some View {
        self.glassEffect(
            .regular,
            in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        )
    }
}
