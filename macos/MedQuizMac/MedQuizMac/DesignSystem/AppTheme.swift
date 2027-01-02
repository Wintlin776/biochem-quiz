import AppKit
import MedQuizCore
import SwiftUI

enum MacAppearanceMode: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .system: "跟随系统"
        case .light: "浅色"
        case .dark: "深色"
        }
    }

    @MainActor
    func apply() {
        switch self {
        case .system: NSApp.appearance = nil
        case .light: NSApp.appearance = NSAppearance(named: .aqua)
        case .dark: NSApp.appearance = NSAppearance(named: .darkAqua)
        }
    }
}

extension NSColor {
    static func hex(_ value: UInt32, alpha: CGFloat = 1.0) -> NSColor {
        NSColor(
            srgbRed: CGFloat((value >> 16) & 0xFF) / 255.0,
            green: CGFloat((value >> 8) & 0xFF) / 255.0,
            blue: CGFloat(value & 0xFF) / 255.0,
            alpha: alpha
        )
    }

    static func dynamic(light: UInt32, dark: UInt32, lightAlpha: CGFloat = 1.0, darkAlpha: CGFloat = 1.0) -> NSColor {
        NSColor(name: nil) { appearance in
            let match = appearance.bestMatch(from: [.darkAqua, .aqua])
            return match == .darkAqua ? .hex(dark, alpha: darkAlpha) : .hex(light, alpha: lightAlpha)
        }
    }

    func resolvedCGColor(for appearance: NSAppearance) -> CGColor {
        var resolved: CGColor = cgColor
        appearance.performAsCurrentDrawingAppearance {
            resolved = self.cgColor
        }
        return resolved
    }

    func resolvedNSColor(for appearance: NSAppearance) -> NSColor {
        var resolved: NSColor = self
        appearance.performAsCurrentDrawingAppearance {
            resolved = NSColor(cgColor: self.cgColor) ?? self
        }
        return resolved
    }
}

/// Unified Light & Dark native desktop palette modeled on Codex and Claude for macOS.
/// Soft warm-neutral tonal rail/inspector paired with a crisp open main canvas and borderless hover controls.
enum ClinicalTheme {
    // Left Sidebar & Right Inspector (dynamically adapts to Light & Dark Mode)
    static let railBg = NSColor.dynamic(light: 0xF6F6F4, dark: 0x161615)
    static let railBorder = NSColor.dynamic(light: 0xE6E6E2, dark: 0x282826)
    static let railInkPrimary = NSColor.dynamic(light: 0x181817, dark: 0xEDEDEB)
    static let railInkSecondary = NSColor.dynamic(light: 0x575752, dark: 0xA3A39E)
    static let railInkMuted = NSColor.dynamic(light: 0x64645E, dark: 0x90908A)
    static let railHover = NSColor.dynamic(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.045, darkAlpha: 0.06)
    static let railActiveBg = NSColor.dynamic(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.075, darkAlpha: 0.10)
    static let railActiveInk = NSColor.dynamic(light: 0x181817, dark: 0xF5F5F3)
    static let railControlBg = NSColor.dynamic(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.045, darkAlpha: 0.07)
    static let railControlBorder = NSColor.dynamic(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.08, darkAlpha: 0.10)
    static let railBadgeAmberBg = NSColor.dynamic(light: 0xB45309, dark: 0xE8B256, lightAlpha: 0.12, darkAlpha: 0.20)
    static let railBadgeAmberInk = NSColor.dynamic(light: 0x9A4608, dark: 0xF4CA7B)

    // Main Workspace Surfaces
    static let canvasBg = NSColor.dynamic(light: 0xFFFFFF, dark: 0x1C1C1B)
    static let paperBg = NSColor.dynamic(light: 0xFFFFFF, dark: 0x242422)
    static let surfaceTint = NSColor.dynamic(light: 0xF7F7F5, dark: 0x222220)
    static let chromeBg = NSColor.dynamic(light: 0xFFFFFF, dark: 0x1C1C1B)
    static let subtleBg = NSColor.dynamic(light: 0xEFEFEC, dark: 0x2A2A28)
    static let hoverBg = NSColor.dynamic(light: 0xF2F2EF, dark: 0x272725)
    static let activePillBg = NSColor.dynamic(light: 0xEAEAE6, dark: 0x2F2F2C)
    static let selectedRowBg = NSColor.dynamic(light: 0xEBEBE7, dark: 0x2B2B29)
    static let hairline = NSColor.dynamic(light: 0xE6E6E2, dark: 0x32322F)
    static let strongBorder = NSColor.dynamic(light: 0xD2D2CC, dark: 0x3E3E3B)

    // Ink Hierarchy (WCAG AA calibrated on canvas & rail)
    static let inkPrimary = NSColor.dynamic(light: 0x181817, dark: 0xEDEDEB)
    static let inkSecondary = NSColor.dynamic(light: 0x4E4E49, dark: 0xA3A39E)
    static let inkTertiary = NSColor.dynamic(light: 0x767670, dark: 0x8E8E89)

    // Monochrome Primary CTA + Restrained Semantic Accent
    static let primaryBtnBg = NSColor.dynamic(light: 0x1A1A19, dark: 0xEDEDEB)
    static let primaryBtnHover = NSColor.dynamic(light: 0x30302E, dark: 0xFFFFFF)
    static let onPrimaryBtn = NSColor.dynamic(light: 0xFFFFFF, dark: 0x161615)

    static let accent = NSColor.dynamic(light: 0x0F6B66, dark: 0x52C7BF)
    static let accentHover = NSColor.dynamic(light: 0x0B5450, dark: 0x68D6CE)
    static let accentSoft = NSColor.dynamic(light: 0x0F6B66, dark: 0x52C7BF, lightAlpha: 0.10, darkAlpha: 0.16)
    static let onAccent = NSColor.dynamic(light: 0xFFFFFF, dark: 0x0B1514)

    static let correct = NSColor.dynamic(light: 0x166E4E, dark: 0x4CC393)
    static let wrong = NSColor.dynamic(light: 0xB53224, dark: 0xF07264)
    static let fuzzy = NSColor.dynamic(light: 0x8E5206, dark: 0xE8B256)
    static let bookmark = NSColor.dynamic(light: 0x2F353B, dark: 0xD4D8DC)
    static let track = NSColor.dynamic(light: 0xE9E9E5, dark: 0x3A3A37)

    // SwiftUI Bridged Colors
    static let railColor = Color(nsColor: railBg)
    static let canvasColor = Color(nsColor: canvasBg)
    static let paperColor = Color(nsColor: paperBg)
    static let surfaceTintColor = Color(nsColor: surfaceTint)
    static let chromeColor = Color(nsColor: chromeBg)
    static let subtleColor = Color(nsColor: subtleBg)
    static let hoverColor = Color(nsColor: hoverBg)
    static let activePillColor = Color(nsColor: activePillBg)
    static let hairlineColor = Color(nsColor: hairline)
    static let strongBorderColor = Color(nsColor: strongBorder)
    static let inkPrimaryColor = Color(nsColor: inkPrimary)
    static let inkSecondaryColor = Color(nsColor: inkSecondary)
    static let inkTertiaryColor = Color(nsColor: inkTertiary)
    static let primaryBtnColor = Color(nsColor: primaryBtnBg)
    static let primaryBtnHoverColor = Color(nsColor: primaryBtnHover)
    static let onPrimaryBtnColor = Color(nsColor: onPrimaryBtn)
    static let accentColor = Color(nsColor: accent)
    static let accentSoftColor = Color(nsColor: accentSoft)
    static let onAccentColor = Color(nsColor: onAccent)
    static let correctColor = Color(nsColor: correct)
    static let wrongColor = Color(nsColor: wrong)
    static let fuzzyColor = Color(nsColor: fuzzy)
    static let bookmarkColor = Color(nsColor: bookmark)
    static let trackColor = Color(nsColor: track)

    // Layout Metrics
    static let headerHeight: CGFloat = 52
    static let tableHeaderHeight: CGFloat = 32
    static let footerBarHeight: CGFloat = 48
    static let readingMaxWidth: CGFloat = 740
    static let cardRadius: CGFloat = 10
    static let controlRadius: CGFloat = 7
    static let keycapRadius: CGFloat = 6

    static func swatchNSColor(for courseID: CourseID) -> NSColor {
        switch courseID {
        case .biochem: .dynamic(light: 0x0F766E, dark: 0x4FD1C5)
        case .histology: .dynamic(light: 0x635599, dark: 0xA69AE0)
        case .immunology: .dynamic(light: 0xB8652E, dark: 0xE59B67)
        case .anatomy: .dynamic(light: 0x2E669E, dark: 0x73ACE3)
        case .mayuan: .dynamic(light: 0x993E51, dark: 0xDF7F93)
        }
    }
}

/// Compatibility bridge exposing semantic tokens across macOS feature views.
enum AppTheme {
    static let brandTint = ClinicalTheme.accentColor
    static let correctColor = ClinicalTheme.correctColor
    static let wrongColor = ClinicalTheme.wrongColor
    static let fuzzyColor = ClinicalTheme.fuzzyColor
    static let bookmarkColor = ClinicalTheme.bookmarkColor

    struct CourseVisualStyle {
        let tint: Color
        let nsColor: NSColor
        let tagline: String
    }

    static func style(for courseID: CourseID) -> CourseVisualStyle {
        let ns = ClinicalTheme.swatchNSColor(for: courseID)
        let tagline = switch courseID {
        case .biochem: "代谢 · 分子生物学"
        case .histology: "组织学 · 胚胎学"
        case .immunology: "章节习题 · 综合模拟"
        case .anatomy: "局部解剖 · 临床病例"
        case .mayuan: "导论至第七章 · 历年真题"
        }
        return CourseVisualStyle(tint: Color(nsColor: ns), nsColor: ns, tagline: tagline)
    }
}
