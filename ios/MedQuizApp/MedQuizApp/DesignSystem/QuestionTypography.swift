import CoreText
import MedQuizCore
import Observation
import SwiftUI
import UIKit

struct QuestionTypography: Equatable, Sendable {
    var englishFont: EnglishFontStyle = .baskerville
    var chineseFont: ChineseFontStyle = .system
    var catalogVersion: Int = 0

    static func isInstalled(_ style: ChineseFontStyle) -> Bool {
        guard let psName = style.regularPostScriptName else { return true }
        return UIFont(name: psName, size: 17) != nil
    }

    func font(
        size: CGFloat,
        isBold: Bool = false,
        isItalic: Bool = false,
        script: QuestionTextScript
    ) -> Font {
        Font(uiFont(size: size, isBold: isBold, isItalic: isItalic, script: script))
    }

    func uiFont(
        size: CGFloat,
        isBold: Bool = false,
        isItalic: Bool = false,
        script: QuestionTextScript
    ) -> UIFont {
        let resolvedScript: QuestionTextScript = (script == .auto) ? .chinese : script
        let zhInstalled = Self.isInstalled(chineseFont)

        switch resolvedScript {
        case .english, .auto:
            let primary = makeEnglishUIFont(size: size, isBold: isBold, isItalic: isItalic)
            if chineseFont != .system, zhInstalled, let zhPS = chinesePostScriptName(isBold: isBold) {
                return makeCascadedFont(
                    primary: primary,
                    fallbackPSName: zhPS,
                    fallbackSize: size * CGFloat(chineseFont.opticalSizeScale)
                )
            }
            return primary

        case .chinese:
            guard chineseFont != .system, zhInstalled, let zhPS = chinesePostScriptName(isBold: isBold) else {
                return makeSystemUIFont(size: size, weight: isBold ? .semibold : .regular, isItalic: isItalic)
            }
            let zhScaled = size * CGFloat(chineseFont.opticalSizeScale)
            if englishFont != .system {
                let primary = makeEnglishUIFont(size: size, isBold: isBold, isItalic: isItalic)
                return makeCascadedFont(primary: primary, fallbackPSName: zhPS, fallbackSize: zhScaled)
            }
            if let zhFont = UIFont(name: zhPS, size: zhScaled) {
                if isItalic, let italicDesc = zhFont.fontDescriptor.withSymbolicTraits(.traitItalic) {
                    return UIFont(descriptor: italicDesc, size: zhScaled)
                }
                return zhFont
            }
            return makeSystemUIFont(size: size, weight: isBold ? .semibold : .regular, isItalic: isItalic)
        }
    }

    func lineSpacing(for script: QuestionTextScript) -> CGFloat {
        let resolved: QuestionTextScript = (script == .auto) ? .chinese : script
        if resolved == .english && englishFont.isSerif {
            return 4.0
        }
        if resolved == .chinese && chineseFont.isClassical && Self.isInstalled(chineseFont) {
            return 4.0
        }
        return 2.5
    }

    private func chinesePostScriptName(isBold: Bool) -> String? {
        if isBold, let boldName = chineseFont.boldPostScriptName, UIFont(name: boldName, size: 17) != nil {
            return boldName
        }
        return chineseFont.regularPostScriptName
    }

    private func makeEnglishUIFont(size: CGFloat, isBold: Bool, isItalic: Bool) -> UIFont {
        let scaled = size * CGFloat(englishFont.opticalSizeScale)
        if let psName = englishPostScriptName(isBold: isBold, isItalic: isItalic),
           let font = UIFont(name: psName, size: scaled) {
            return font
        }
        if englishFont == .newYork {
            let base = UIFont.systemFont(ofSize: scaled, weight: isBold ? .semibold : .regular)
            var desc = base.fontDescriptor.withDesign(.serif) ?? base.fontDescriptor
            if isItalic {
                desc = desc.withSymbolicTraits(.traitItalic) ?? desc
            }
            return UIFont(descriptor: desc, size: scaled)
        }
        return makeSystemUIFont(size: scaled, weight: isBold ? .semibold : .regular, isItalic: isItalic)
    }

    private func englishPostScriptName(isBold: Bool, isItalic: Bool) -> String? {
        switch (isBold, isItalic) {
        case (true, true): englishFont.boldItalicPostScriptName ?? englishFont.boldPostScriptName ?? englishFont.regularPostScriptName
        case (true, false): englishFont.boldPostScriptName ?? englishFont.regularPostScriptName
        case (false, true): englishFont.italicPostScriptName ?? englishFont.regularPostScriptName
        case (false, false): englishFont.regularPostScriptName
        }
    }

    private func makeSystemUIFont(size: CGFloat, weight: UIFont.Weight, isItalic: Bool) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: weight)
        if isItalic, let desc = base.fontDescriptor.withSymbolicTraits(.traitItalic) {
            return UIFont(descriptor: desc, size: size)
        }
        return base
    }

    private func makeCascadedFont(primary: UIFont, fallbackPSName: String, fallbackSize: CGFloat) -> UIFont {
        let fallbackDesc = UIFontDescriptor(name: fallbackPSName, size: fallbackSize)
        let cascadedDesc = primary.fontDescriptor.addingAttributes([
            .cascadeList: [fallbackDesc],
        ])
        return UIFont(descriptor: cascadedDesc, size: primary.pointSize)
    }
}

extension EnvironmentValues {
    @Entry var questionTypography = QuestionTypography()
}

@Observable
@MainActor
final class SystemFontDownloader {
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
            if style == .system || QuestionTypography.isInstalled(style) {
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
        if QuestionTypography.isInstalled(style) {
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
            if QuestionTypography.isInstalled(style) {
                states[style] = .ready
                catalogVersion += 1
            } else {
                states[style] = .failed("系统字体暂未就绪，联网或真机环境会自动下载")
            }
        case .willBeginQuerying:
            break
        @unknown default:
            break
        }
    }
}
