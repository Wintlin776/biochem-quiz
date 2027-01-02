import AppKit
import CoreText
import MedQuizCore
import Observation
import SwiftUI

struct MacQuestionTypography: Equatable, Sendable {
    var englishFont: EnglishFontStyle = .baskerville
    var chineseFont: ChineseFontStyle = .system
    var catalogVersion: Int = 0

    static func isInstalled(_ style: ChineseFontStyle) -> Bool {
        guard let psName = style.regularPostScriptName else { return true }
        return NSFont(name: psName, size: 16) != nil
    }

    func font(
        size: CGFloat,
        isBold: Bool = false,
        isItalic: Bool = false,
        script: QuestionTextScript
    ) -> Font {
        Font(nsFont(size: size, isBold: isBold, isItalic: isItalic, script: script))
    }

    func nsFont(
        size: CGFloat,
        isBold: Bool = false,
        isItalic: Bool = false,
        script: QuestionTextScript
    ) -> NSFont {
        let resolvedScript: QuestionTextScript = (script == .auto) ? .chinese : script
        let zhInstalled = Self.isInstalled(chineseFont)

        switch resolvedScript {
        case .english, .auto:
            let primary = makeEnglishNSFont(size: size, isBold: isBold, isItalic: isItalic)
            if chineseFont != .system, zhInstalled, let zhPS = chinesePostScriptName(isBold: isBold) {
                return makeCascadedFont(
                    primary: primary,
                    fallbackPSName: zhPS,
                    fallbackSize: size * CGFloat(chineseFont.opticalSizeScale)
                )
            }
            return primary

        case .chinese:
            if chineseFont == .system || !zhInstalled {
                guard englishFont != .system else {
                    return makeSystemNSFont(size: size, weight: isBold ? .semibold : .regular, isItalic: isItalic)
                }
                let primary = makeEnglishNSFont(size: size, isBold: isBold, isItalic: isItalic)
                let fallbackPS = isBold ? "PingFangSC-Semibold" : "PingFangSC-Regular"
                if NSFont(name: fallbackPS, size: size) != nil {
                    return makeCascadedFont(primary: primary, fallbackPSName: fallbackPS, fallbackSize: size)
                }
                return makeCascadedFont(
                    primary: primary,
                    fallbackPSName: NSFont.systemFont(ofSize: size, weight: isBold ? .semibold : .regular).fontName,
                    fallbackSize: size
                )
            }
            guard let zhPS = chinesePostScriptName(isBold: isBold) else {
                return makeSystemNSFont(size: size, weight: isBold ? .semibold : .regular, isItalic: isItalic)
            }
            let zhScaled = size * CGFloat(chineseFont.opticalSizeScale)
            if englishFont != .system {
                let primary = makeEnglishNSFont(size: size, isBold: isBold, isItalic: isItalic)
                return makeCascadedFont(primary: primary, fallbackPSName: zhPS, fallbackSize: zhScaled)
            }
            if let zhFont = NSFont(name: zhPS, size: zhScaled) {
                if isItalic {
                    let italicDesc = zhFont.fontDescriptor.withSymbolicTraits(.italic)
                    return NSFont(descriptor: italicDesc, size: zhScaled) ?? zhFont
                }
                return zhFont
            }
            return makeSystemNSFont(size: size, weight: isBold ? .semibold : .regular, isItalic: isItalic)
        }
    }

    func lineSpacing(for script: QuestionTextScript) -> CGFloat {
        let resolved: QuestionTextScript = (script == .auto) ? .chinese : script
        if resolved == .english && englishFont.isSerif {
            return 4.5
        }
        if resolved == .chinese && chineseFont.isClassical && Self.isInstalled(chineseFont) {
            return 4.5
        }
        return 3.0
    }

    private func chinesePostScriptName(isBold: Bool) -> String? {
        if isBold, let boldName = chineseFont.boldPostScriptName, NSFont(name: boldName, size: 16) != nil {
            return boldName
        }
        return chineseFont.regularPostScriptName
    }

    private func makeEnglishNSFont(size: CGFloat, isBold: Bool, isItalic: Bool) -> NSFont {
        let scaled = size * CGFloat(englishFont.opticalSizeScale)
        if let psName = englishPostScriptName(isBold: isBold, isItalic: isItalic),
           let font = NSFont(name: psName, size: scaled) {
            return font
        }
        if englishFont == .newYork {
            let base = NSFont.systemFont(ofSize: scaled, weight: isBold ? .semibold : .regular)
            var desc = base.fontDescriptor.withDesign(.serif) ?? base.fontDescriptor
            if isItalic {
                desc = desc.withSymbolicTraits(.italic)
            }
            return NSFont(descriptor: desc, size: scaled) ?? base
        }
        return makeSystemNSFont(size: scaled, weight: isBold ? .semibold : .regular, isItalic: isItalic)
    }

    private func englishPostScriptName(isBold: Bool, isItalic: Bool) -> String? {
        switch (isBold, isItalic) {
        case (true, true): englishFont.boldItalicPostScriptName ?? englishFont.boldPostScriptName ?? englishFont.regularPostScriptName
        case (true, false): englishFont.boldPostScriptName ?? englishFont.regularPostScriptName
        case (false, true): englishFont.italicPostScriptName ?? englishFont.regularPostScriptName
        case (false, false): englishFont.regularPostScriptName
        }
    }

    private func makeSystemNSFont(size: CGFloat, weight: NSFont.Weight, isItalic: Bool) -> NSFont {
        let base = NSFont.systemFont(ofSize: size, weight: weight)
        if isItalic {
            let desc = base.fontDescriptor.withSymbolicTraits(.italic)
            return NSFont(descriptor: desc, size: size) ?? base
        }
        return base
    }

    private func makeCascadedFont(primary: NSFont, fallbackPSName: String, fallbackSize: CGFloat) -> NSFont {
        let fallbackDesc = NSFontDescriptor(name: fallbackPSName, size: fallbackSize)
        let cascadedDesc = primary.fontDescriptor.addingAttributes([
            .cascadeList: [fallbackDesc]
        ])
        return NSFont(descriptor: cascadedDesc, size: primary.pointSize) ?? primary
    }
}

extension EnvironmentValues {
    @Entry var macQuestionTypography = MacQuestionTypography()
}

@Observable
@MainActor
final class MacFontDownloader {
    enum AssetState: Equatable {
        case ready
        case notInstalled
        case downloading(Double)
        case failed(String)
    }

    var states: [ChineseFontStyle: AssetState] = [:]
    var catalogVersion: Int = 0

    init() {
        refreshStates()
    }

    func refreshStates() {
        var next: [ChineseFontStyle: AssetState] = [:]
        for style in ChineseFontStyle.allCases {
            if style == .system || MacQuestionTypography.isInstalled(style) {
                next[style] = .ready
            } else if case .downloading(let pct) = states[style] {
                next[style] = .downloading(pct)
            } else {
                next[style] = .notInstalled
            }
        }
        states = next
    }

    func ensureAvailable(_ style: ChineseFontStyle) {
        guard style != .system else {
            states[.system] = .ready
            return
        }
        if MacQuestionTypography.isInstalled(style) {
            states[style] = .ready
            return
        }
        if case .downloading = states[style] {
            return
        }

        states[style] = .downloading(0)
        Self.matchFontDescriptors(postScriptNames: style.downloadablePostScriptNames) { [weak self] rawState, pct, errMsg in
            Task { @MainActor [weak self] in
                self?.handleMatchingEvent(style: style, stateRaw: rawState, percent: pct, errorMessage: errMsg)
            }
        }
    }

    /// Runs outside `@MainActor` so Swift 6 does not insert a main-queue assertion
    /// inside CoreText's background progress handler.
    private nonisolated static func matchFontDescriptors(
        postScriptNames: [String],
        onEvent: @escaping @Sendable (UInt32, Double, String?) -> Void
    ) {
        let descriptors = postScriptNames.map { psName in
            CTFontDescriptorCreateWithAttributes([kCTFontNameAttribute: psName] as CFDictionary)
        }
        CTFontDescriptorMatchFontDescriptorsWithProgressHandler(descriptors as CFArray, nil) { state, progressDict in
            let rawState = state.rawValue
            let dict = progressDict as NSDictionary
            let pct = dict[kCTFontDescriptorMatchingPercentage] as? Double ?? 0
            let errMsg = (dict[kCTFontDescriptorMatchingError] as? NSError)?.localizedDescription
            onEvent(rawState, pct, errMsg)
            return true
        }
    }

    private func handleMatchingEvent(
        style: ChineseFontStyle,
        stateRaw: UInt32,
        percent: Double,
        errorMessage: String?
    ) {
        guard let state = CTFontDescriptorMatchingState(rawValue: stateRaw) else { return }
        switch state {
        case .didBegin, .willBeginDownloading, .downloading, .didFinishDownloading, .didMatch, .stalled:
            states[style] = .downloading(min(max(percent, 0), 100))
        case .didFailWithError:
            states[style] = .failed(errorMessage ?? "下载失败，请检查网络后重试")
        case .didFinish:
            if MacQuestionTypography.isInstalled(style) {
                states[style] = .ready
                catalogVersion += 1
            } else {
                states[style] = .failed("系统字体暂未就绪，联网后会自动尝试下载")
            }
        case .willBeginQuerying:
            break
        @unknown default:
            break
        }
    }
}
