import MedQuizCore
import MedQuizMath
import SwiftUI

/// Native SwiftUI renderer for `[RichBlock]` — zero WKWebView.
/// Supports classical cascaded English/Chinese typography, inline `AttributedString`,
/// flat hairline clinical tables, and `SwiftMath` CoreText/CoreGraphics LaTeX formulas.
struct RichContentView: View {
    @Environment(\.macQuestionTypography) private var typography

    let blocks: [RichBlock]
    var fontSize: CGFloat = 15.5
    var textColor: Color = ClinicalTheme.inkPrimaryColor
    var script: QuestionTextScript = .auto

    init(
        _ raw: String,
        fontSize: CGFloat = 15.5,
        textColor: Color = ClinicalTheme.inkPrimaryColor,
        script: QuestionTextScript = .auto
    ) {
        self.blocks = QuestionHTMLParser.parse(raw)
        self.fontSize = fontSize
        self.textColor = textColor
        self.script = script
    }

    init(
        blocks: [RichBlock],
        fontSize: CGFloat = 15.5,
        textColor: Color = ClinicalTheme.inkPrimaryColor,
        script: QuestionTextScript = .auto
    ) {
        self.blocks = blocks
        self.fontSize = fontSize
        self.textColor = textColor
        self.script = script
    }

    private var resolvedScript: QuestionTextScript {
        if script != .auto { return script }
        let sample = blocks.map { block -> String in
            switch block {
            case .paragraph(let inlines): QuestionHTMLParser.plainText(from: inlines)
            case .orderedList(let items): items.map(QuestionHTMLParser.plainText(from:)).joined()
            case .table: ""
            }
        }.joined()
        return QuestionTextScript.detect(in: sample)
    }

    var body: some View {
        let activeScript = resolvedScript
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .paragraph(let inlines):
                    inlineBlockView(inlines, activeScript: activeScript)
                case .orderedList(let items):
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(index + 1).")
                                    .font(.system(size: fontSize).monospacedDigit())
                                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                                inlineBlockView(item, activeScript: activeScript)
                            }
                        }
                    }
                case .table(let headers, let rows):
                    ClinicalRichTableView(headers: headers, rows: rows, fontSize: max(12, fontSize - 2))
                }
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func inlineBlockView(_ inlines: [RichInline], activeScript: QuestionTextScript) -> some View {
        let hasEmbeddedMath = inlines.contains {
            switch $0 {
            case .latex, .fraction: true
            default: false
            }
        }

        if hasEmbeddedMath {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(splitSegments(inlines).enumerated()), id: \.offset) { _, segment in
                    switch segment {
                    case .attributed(let runs):
                        Text(buildAttributedString(from: runs, baseSize: fontSize, color: textColor, activeScript: activeScript))
                            .lineSpacing(typography.lineSpacing(for: activeScript))
                            .fixedSize(horizontal: false, vertical: true)
                    case .math(let expr):
                        ScrollView(.horizontal, showsIndicators: false) {
                            MathFormulaView(expr, fontSize: fontSize + 1, mode: .text, preprocessChemistry: false, color: textColor)
                                .padding(.vertical, 2)
                        }
                    case .fraction(let num, let den):
                        FractionInlineView(numerator: num, denominator: den, fontSize: fontSize, color: textColor, script: activeScript)
                    }
                }
            }
        } else {
            Text(buildAttributedString(from: inlines, baseSize: fontSize, color: textColor, activeScript: activeScript))
                .lineSpacing(typography.lineSpacing(for: activeScript))
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private enum InlineSegment {
        case attributed([RichInline])
        case math(String)
        case fraction([RichInline], [RichInline])
    }

    private func splitSegments(_ inlines: [RichInline]) -> [InlineSegment] {
        var segments: [InlineSegment] = []
        var buffer: [RichInline] = []

        func flush() {
            if !buffer.isEmpty {
                segments.append(.attributed(buffer))
                buffer.removeAll(keepingCapacity: true)
            }
        }

        for item in inlines {
            switch item {
            case .latex(let expr):
                flush()
                segments.append(.math(expr))
            case .fraction(let num, let den):
                flush()
                segments.append(.fraction(num, den))
            default:
                buffer.append(item)
            }
        }
        flush()
        return segments
    }

    private func buildAttributedString(
        from inlines: [RichInline],
        baseSize: CGFloat,
        color: Color,
        activeScript: QuestionTextScript
    ) -> AttributedString {
        var result = AttributedString()
        appendInlines(
            inlines,
            into: &result,
            fontSize: baseSize,
            isBold: false,
            isItalic: false,
            baselineOffset: 0,
            color: color,
            activeScript: activeScript
        )
        return result
    }

    private func appendInlines(
        _ inlines: [RichInline],
        into target: inout AttributedString,
        fontSize: CGFloat,
        isBold: Bool,
        isItalic: Bool,
        baselineOffset: CGFloat,
        color: Color,
        activeScript: QuestionTextScript
    ) {
        for inline in inlines {
            switch inline {
            case .text(let s):
                var chunk = AttributedString(s)
                chunk.font = typography.font(size: fontSize, isBold: isBold, isItalic: isItalic, script: activeScript)
                chunk.foregroundColor = color
                if baselineOffset != 0 {
                    chunk.baselineOffset = baselineOffset
                }
                target.append(chunk)
            case .lineBreak:
                target.append(AttributedString("\n"))
            case .bold(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: true, isItalic: isItalic, baselineOffset: baselineOffset, color: color, activeScript: activeScript)
            case .italic(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: isBold, isItalic: true, baselineOffset: baselineOffset, color: color, activeScript: activeScript)
            case .subscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset - fontSize * 0.2, color: color, activeScript: activeScript)
            case .superscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset + fontSize * 0.34, color: color, activeScript: activeScript)
            case .latex(let expr):
                var chunk = AttributedString(expr)
                chunk.font = .system(size: fontSize, design: .serif).italic()
                chunk.foregroundColor = color
                target.append(chunk)
            case .fraction(let num, let den):
                let numText = QuestionHTMLParser.plainText(from: num)
                let denText = QuestionHTMLParser.plainText(from: den)
                var chunk = AttributedString("(\(numText))/(\(denText))")
                chunk.font = .system(size: fontSize, design: .serif)
                chunk.foregroundColor = color
                target.append(chunk)
            }
        }
    }
}

private struct FractionInlineView: View {
    let numerator: [RichInline]
    let denominator: [RichInline]
    let fontSize: CGFloat
    let color: Color
    let script: QuestionTextScript

    var body: some View {
        VStack(spacing: 2) {
            RichContentView(blocks: [.paragraph(numerator)], fontSize: fontSize * 0.88, textColor: color, script: script)
            Rectangle()
                .fill(color.opacity(0.78))
                .frame(height: 1)
            RichContentView(blocks: [.paragraph(denominator)], fontSize: fontSize * 0.88, textColor: color, script: script)
        }
        .fixedSize(horizontal: true, vertical: true)
    }
}

private struct ClinicalRichTableView: View {
    let headers: [RichTableCell]
    let rows: [[RichTableCell]]
    let fontSize: CGFloat

    var body: some View {
        ScrollView(.horizontal, showsIndicators: true) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                if !headers.isEmpty {
                    GridRow {
                        ForEach(Array(headers.enumerated()), id: \.offset) { _, cell in
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: ClinicalTheme.inkPrimaryColor)
                                .fontWeight(.semibold)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(minWidth: 92, alignment: .leading)
                                .gridCellColumns(cell.colSpan)
                                .background(ClinicalTheme.surfaceTintColor)
                                .overlay(Rectangle().stroke(ClinicalTheme.hairlineColor, lineWidth: 0.5))
                        }
                    }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { rowIdx, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: ClinicalTheme.inkPrimaryColor)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(minWidth: 92, maxWidth: 260, alignment: .leading)
                                .gridCellColumns(cell.colSpan)
                                .background(rowIdx.isMultiple(of: 2) ? ClinicalTheme.paperColor : ClinicalTheme.surfaceTintColor.opacity(0.55))
                                .overlay(Rectangle().stroke(ClinicalTheme.hairlineColor, lineWidth: 0.5))
                        }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                    .stroke(ClinicalTheme.hairlineColor, lineWidth: 0.75)
            )
        }
    }
}
