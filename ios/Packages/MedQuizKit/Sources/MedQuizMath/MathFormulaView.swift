import MedQuizCore
import SwiftUI
@preconcurrency import SwiftMath

public enum MathDisplayMode: Sendable, Equatable {
    case display
    case text
}

public enum MathFormulaRenderer {
    /// Returns parsed SwiftMath latex string after optional `\ce{...}` preprocessing,
    /// along with whether `MTMathListBuilder` accepts it cleanly.
    public static func validateLatex(_ raw: String, preprocessChemistry: Bool = true) -> (latex: String, valid: Bool, errorMessage: String?) {
        let prepared = preprocessChemistry ? ChemLatexPreprocessor.preprocess(raw) : raw
        var err: NSError?
        let list = MTMathListBuilder.build(fromString: prepared, error: &err)
        if let list, list.atoms.count > 0, err == nil {
            return (prepared, true, nil)
        }
        return (prepared, false, err?.localizedDescription)
    }
}

/// Pure native CoreText/CoreGraphics LaTeX renderer backed by `SwiftMath` (zero WKWebView).
public struct MathFormulaView: View {
    public let latex: String
    public var fontSize: CGFloat
    public var mode: MathDisplayMode
    public var preprocessChemistry: Bool
    public var color: Color

    public init(
        _ latex: String,
        fontSize: CGFloat = 17,
        mode: MathDisplayMode = .display,
        preprocessChemistry: Bool = true,
        color: Color = .primary
    ) {
        self.latex = latex
        self.fontSize = fontSize
        self.mode = mode
        self.preprocessChemistry = preprocessChemistry
        self.color = color
    }

    private var preparedLatex: String {
        preprocessChemistry ? ChemLatexPreprocessor.preprocess(latex) : latex
    }

    public var body: some View {
        let check = MathFormulaRenderer.validateLatex(latex, preprocessChemistry: preprocessChemistry)
        if check.valid {
            NativeMathLabel(
                latex: check.latex,
                fontSize: fontSize,
                mode: mode,
                color: color
            )
            .accessibilityLabel(Text(latex))
        } else {
            Text(latex)
                .font(.system(size: fontSize, design: .serif))
                .italic()
                .foregroundStyle(color)
        }
    }
}

#if canImport(UIKit)
import UIKit

@MainActor
private struct NativeMathLabel: UIViewRepresentable {
    let latex: String
    let fontSize: CGFloat
    let mode: MathDisplayMode
    let color: Color

    func makeUIView(context: Context) -> MTMathUILabel {
        let label = MTMathUILabel()
        label.backgroundColor = .clear
        label.textAlignment = mode == .display ? .center : .left
        label.setContentHuggingPriority(.required, for: .horizontal)
        label.setContentHuggingPriority(.required, for: .vertical)
        label.setContentCompressionResistancePriority(.required, for: .vertical)
        return label
    }

    func updateUIView(_ uiView: MTMathUILabel, context: Context) {
        uiView.latex = latex
        uiView.fontSize = fontSize
        uiView.labelMode = mode == .display ? .display : .text
        uiView.textColor = UIColor(color)
        uiView.textAlignment = mode == .display ? .center : .left
        uiView.invalidateIntrinsicContentSize()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: MTMathUILabel, context: Context) -> CGSize? {
        let intrinsic = uiView.sizeThatFits(CGSize(width: proposal.width ?? .greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
        if let proposedWidth = proposal.width, mode == .display, proposedWidth.isFinite {
            return CGSize(width: max(intrinsic.width, proposedWidth), height: intrinsic.height + 4)
        }
        return CGSize(width: intrinsic.width + 2, height: intrinsic.height + 2)
    }
}
#elseif canImport(AppKit)
import AppKit

@MainActor
private struct NativeMathLabel: NSViewRepresentable {
    let latex: String
    let fontSize: CGFloat
    let mode: MathDisplayMode
    let color: Color

    func makeNSView(context: Context) -> MTMathUILabel {
        let label = MTMathUILabel()
        label.textAlignment = mode == .display ? .center : .left
        return label
    }

    func updateNSView(_ nsView: MTMathUILabel, context: Context) {
        nsView.latex = latex
        nsView.fontSize = fontSize
        nsView.labelMode = mode == .display ? .display : .text
        nsView.textColor = NSColor(color)
        nsView.invalidateIntrinsicContentSize()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: MTMathUILabel, context: Context) -> CGSize? {
        let size = nsView.intrinsicContentSize
        return CGSize(width: max(size.width, 1), height: max(size.height, 1))
    }
}
#endif
