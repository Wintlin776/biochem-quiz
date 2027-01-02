import Foundation

public enum EnglishFontStyle: String, CaseIterable, Codable, Sendable, Identifiable {
    case baskerville
    case iowan
    case palatino
    case charter
    case newYork
    case system

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .baskerville: "Baskerville"
        case .iowan: "Iowan Old Style"
        case .palatino: "Palatino"
        case .charter: "Charter"
        case .newYork: "New York"
        case .system: "系统无衬线"
        }
    }

    public var subtitle: String {
        switch self {
        case .baskerville: "古典英伦 · 默认"
        case .iowan: "经典书卷"
        case .palatino: "文艺复兴"
        case .charter: "学术印刷"
        case .newYork: "Apple 现代衬线"
        case .system: "SF Pro"
        }
    }

    public var regularPostScriptName: String? {
        switch self {
        case .baskerville: "Baskerville"
        case .iowan: "IowanOldStyle-Roman"
        case .palatino: "Palatino-Roman"
        case .charter: "Charter-Roman"
        case .newYork, .system: nil
        }
    }

    public var boldPostScriptName: String? {
        switch self {
        case .baskerville: "Baskerville-SemiBold"
        case .iowan: "IowanOldStyle-Bold"
        case .palatino: "Palatino-Bold"
        case .charter: "Charter-Bold"
        case .newYork, .system: nil
        }
    }

    public var italicPostScriptName: String? {
        switch self {
        case .baskerville: "Baskerville-Italic"
        case .iowan: "IowanOldStyle-Italic"
        case .palatino: "Palatino-Italic"
        case .charter: "Charter-Italic"
        case .newYork, .system: nil
        }
    }

    public var boldItalicPostScriptName: String? {
        switch self {
        case .baskerville: "Baskerville-SemiBoldItalic"
        case .iowan: "IowanOldStyle-BoldItalic"
        case .palatino: "Palatino-BoldItalic"
        case .charter: "Charter-BoldItalic"
        case .newYork, .system: nil
        }
    }

    public var opticalSizeScale: Double {
        switch self {
        case .baskerville: 1.07
        case .iowan: 1.03
        case .palatino: 1.05
        case .charter: 1.02
        case .newYork: 1.02
        case .system: 1.0
        }
    }

    public var isSerif: Bool {
        self != .system
    }
}

public enum ChineseFontStyle: String, CaseIterable, Codable, Sendable, Identifiable {
    case system
    case songti
    case kaiti

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .system: "系统黑体"
        case .songti: "华文宋体"
        case .kaiti: "华文楷体"
        }
    }

    public var shortLabel: String {
        switch self {
        case .system: "黑体"
        case .songti: "宋体"
        case .kaiti: "楷体"
        }
    }

    public var subtitle: String {
        switch self {
        case .system: "苹方 · 默认"
        case .songti: "古典衬线 · 系统字体"
        case .kaiti: "书卷楷书 · 系统字体"
        }
    }

    public var regularPostScriptName: String? {
        switch self {
        case .system: nil
        case .songti: "STSongti-SC-Regular"
        case .kaiti: "STKaitiSC-Regular"
        }
    }

    public var boldPostScriptName: String? {
        switch self {
        case .system: nil
        case .songti: "STSongti-SC-Bold"
        case .kaiti: "STKaitiSC-Bold"
        }
    }

    public var downloadablePostScriptNames: [String] {
        switch self {
        case .system: []
        case .songti: ["STSongti-SC-Regular", "STSongti-SC-Bold"]
        case .kaiti: ["STKaitiSC-Regular", "STKaitiSC-Bold"]
        }
    }

    public var opticalSizeScale: Double {
        switch self {
        case .system: 1.0
        case .songti: 1.04
        case .kaiti: 1.06
        }
    }

    public var isClassical: Bool {
        self != .system
    }
}

public enum QuestionTextScript: Sendable, Equatable {
    case auto
    case english
    case chinese

    /// Classifies text containing at least one ASCII Latin letter and zero CJK ideographs as `.english`.
    public static func detect(in text: String) -> QuestionTextScript {
        var hasLatin = false
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x3400...0x9FFF).contains(v) || (0xF900...0xFAFF).contains(v) {
                return .chinese
            }
            if (0x41...0x5A).contains(v) || (0x61...0x7A).contains(v) {
                hasLatin = true
            }
        }
        return hasLatin ? .english : .chinese
    }
}
