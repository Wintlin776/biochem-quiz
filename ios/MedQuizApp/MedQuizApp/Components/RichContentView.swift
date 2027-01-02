import MedQuizCore
import MedQuizMath
import SwiftUI

/// Native SwiftUI renderer for `[RichBlock]` — zero WKWebView.
/// Supports inline `AttributedString` (sub/sup/bold/italic), SwiftUI `Grid` tables,
/// and `SwiftMath` CoreText/CoreGraphics LaTeX formulas.
struct RichContentView: View {
    @Environment(\.questionTypography) private var typography

    let blocks: [RichBlock]
    var fontSize: CGFloat = 16
    var textColor: Color = .primary
    var script: QuestionTextScript = .auto

    init(
        _ raw: String,
        fontSize: CGFloat = 16,
        textColor: Color = .primary,
        script: QuestionTextScript = .auto
    ) {
        self.blocks = QuestionHTMLParser.parse(raw)
        self.fontSize = fontSize
        self.textColor = textColor
        self.script = script
    }

    init(
        blocks: [RichBlock],
        fontSize: CGFloat = 16,
        textColor: Color = .primary,
        script: QuestionTextScript = .auto
    ) {
        self.blocks = blocks
        self.fontSize = fontSize
        self.textColor = textColor
        self.script = script
    }

    private var effectiveScript: QuestionTextScript {
        if script != .auto { return script }
        let sample = blocks.compactMap { block -> String? in
            switch block {
            case .paragraph(let inlines): QuestionHTMLParser.plainText(from: inlines)
            case .orderedList(let items): items.map { QuestionHTMLParser.plainText(from: $0) }.joined(separator: " ")
            case .table(let headers, let rows):
                (headers.map { QuestionHTMLParser.plainText(from: $0.content) }
                    + rows.flatMap { $0.map { QuestionHTMLParser.plainText(from: $0.content) } }).joined(separator: " ")
            }
        }.joined(separator: " ")
        return QuestionTextScript.detect(in: sample)
    }

    var body: some View {
        let resolvedScript = effectiveScript
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .paragraph(let inlines):
                    inlineBlockView(inlines, script: resolvedScript)
                case .orderedList(let items):
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(index + 1).")
                                    .font(typography.font(size: fontSize, script: resolvedScript).monospacedDigit())
                                    .foregroundStyle(.secondary)
                                inlineBlockView(item, script: resolvedScript)
                            }
                        }
                    }
                case .table(let headers, let rows):
                    NativeRichTableView(headers: headers, rows: rows, fontSize: max(12, fontSize - 2), script: resolvedScript)
                }
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func inlineBlockView(_ inlines: [RichInline], script resolvedScript: QuestionTextScript) -> some View {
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
                        Text(buildAttributedString(from: runs, baseSize: fontSize, color: textColor, script: resolvedScript))
                            .lineSpacing(typography.lineSpacing(for: resolvedScript))
                            .fixedSize(horizontal: false, vertical: true)
                    case .math(let expr):
                        ScrollView(.horizontal, showsIndicators: false) {
                            MathFormulaView(expr, fontSize: fontSize + 1, mode: .text, preprocessChemistry: false, color: textColor)
                                .padding(.vertical, 2)
                        }
                    case .fraction(let num, let den):
                        FractionInlineView(numerator: num, denominator: den, fontSize: fontSize, color: textColor, script: resolvedScript)
                    }
                }
            }
        } else {
            Text(buildAttributedString(from: inlines, baseSize: fontSize, color: textColor, script: resolvedScript))
                .lineSpacing(typography.lineSpacing(for: resolvedScript))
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
        script resolvedScript: QuestionTextScript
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
            script: resolvedScript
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
        script resolvedScript: QuestionTextScript
    ) {
        for inline in inlines {
            switch inline {
            case .text(let s):
                var chunk = AttributedString(s)
                chunk.font = typography.font(size: fontSize, isBold: isBold, isItalic: isItalic, script: resolvedScript)
                chunk.foregroundColor = color
                if baselineOffset != 0 {
                    chunk.baselineOffset = baselineOffset
                }
                target.append(chunk)
            case .lineBreak:
                target.append(AttributedString("\n"))
            case .bold(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: true, isItalic: isItalic, baselineOffset: baselineOffset, color: color, script: resolvedScript)
            case .italic(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: isBold, isItalic: true, baselineOffset: baselineOffset, color: color, script: resolvedScript)
            case .subscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset - fontSize * 0.2, color: color, script: resolvedScript)
            case .superscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset + fontSize * 0.34, color: color, script: resolvedScript)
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
                .fill(color.opacity(0.8))
                .frame(height: 1)
            RichContentView(blocks: [.paragraph(denominator)], fontSize: fontSize * 0.88, textColor: color, script: script)
        }
        .fixedSize(horizontal: true, vertical: true)
    }
}

private struct NativeRichTableView: View {
    let headers: [RichTableCell]
    let rows: [[RichTableCell]]
    let fontSize: CGFloat
    let script: QuestionTextScript

    var body: some View {
        ScrollView(.horizontal, showsIndicators: true) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                if !headers.isEmpty {
                    GridRow {
                        ForEach(Array(headers.enumerated()), id: \.offset) { _, cell in
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: .primary, script: script)
                                .fontWeight(.semibold)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(minWidth: 92, alignment: .leading)
                                .gridCellColumns(cell.colSpan)
                                .background(Color.accentColor.opacity(0.10))
                                .overlay(Rectangle().stroke(Color(.separator).opacity(0.45), lineWidth: 0.5))
                        }
                    }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { rowIdx, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: .primary, script: script)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(minWidth: 92, maxWidth: 260, alignment: .leading)
                                .gridCellColumns(cell.colSpan)
                                .background(rowIdx.isMultiple(of: 2) ? Color(.secondarySystemGroupedBackground) : Color(.tertiarySystemGroupedBackground))
                                .overlay(Rectangle().stroke(Color(.separator).opacity(0.35), lineWidth: 0.5))
                        }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(Color(.separator).opacity(0.5), lineWidth: 0.75)
            )
        }
    }
}
