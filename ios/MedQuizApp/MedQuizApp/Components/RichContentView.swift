import MedQuizCore
import MedQuizMath
import SwiftUI

/// Native SwiftUI renderer for `[RichBlock]` — zero WKWebView.
/// Supports inline `AttributedString` (sub/sup/bold/italic), SwiftUI `Grid` tables,
/// and `SwiftMath` CoreText/CoreGraphics LaTeX formulas.
struct RichContentView: View {
    let blocks: [RichBlock]
    var fontSize: CGFloat = 16
    var textColor: Color = .primary

    init(_ raw: String, fontSize: CGFloat = 16, textColor: Color = .primary) {
        self.blocks = QuestionHTMLParser.parse(raw)
        self.fontSize = fontSize
        self.textColor = textColor
    }

    init(blocks: [RichBlock], fontSize: CGFloat = 16, textColor: Color = .primary) {
        self.blocks = blocks
        self.fontSize = fontSize
        self.textColor = textColor
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .paragraph(let inlines):
                    inlineBlockView(inlines)
                case .orderedList(let items):
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(index + 1).")
                                    .font(.system(size: fontSize).monospacedDigit())
                                    .foregroundStyle(.secondary)
                                inlineBlockView(item)
                            }
                        }
                    }
                case .table(let headers, let rows):
                    NativeRichTableView(headers: headers, rows: rows, fontSize: max(12, fontSize - 2))
                }
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func inlineBlockView(_ inlines: [RichInline]) -> some View {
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
                        Text(buildAttributedString(from: runs, baseSize: fontSize, color: textColor))
                            .fixedSize(horizontal: false, vertical: true)
                    case .math(let expr):
                        ScrollView(.horizontal, showsIndicators: false) {
                            MathFormulaView(expr, fontSize: fontSize + 1, mode: .text, preprocessChemistry: false, color: textColor)
                                .padding(.vertical, 2)
                        }
                    case .fraction(let num, let den):
                        FractionInlineView(numerator: num, denominator: den, fontSize: fontSize, color: textColor)
                    }
                }
            }
        } else {
            Text(buildAttributedString(from: inlines, baseSize: fontSize, color: textColor))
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
        color: Color
    ) -> AttributedString {
        var result = AttributedString()
        appendInlines(
            inlines,
            into: &result,
            fontSize: baseSize,
            isBold: false,
            isItalic: false,
            baselineOffset: 0,
            color: color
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
        color: Color
    ) {
        for inline in inlines {
            switch inline {
            case .text(let s):
                var chunk = AttributedString(s)
                var font = Font.system(size: fontSize, weight: isBold ? .semibold : .regular)
                if isItalic { font = font.italic() }
                chunk.font = font
                chunk.foregroundColor = color
                if baselineOffset != 0 {
                    chunk.baselineOffset = baselineOffset
                }
                target.append(chunk)
            case .lineBreak:
                target.append(AttributedString("\n"))
            case .bold(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: true, isItalic: isItalic, baselineOffset: baselineOffset, color: color)
            case .italic(let children):
                appendInlines(children, into: &target, fontSize: fontSize, isBold: isBold, isItalic: true, baselineOffset: baselineOffset, color: color)
            case .subscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset - fontSize * 0.2, color: color)
            case .superscript(let children):
                appendInlines(children, into: &target, fontSize: fontSize * 0.76, isBold: isBold, isItalic: isItalic, baselineOffset: baselineOffset + fontSize * 0.34, color: color)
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

    var body: some View {
        VStack(spacing: 2) {
            RichContentView(blocks: [.paragraph(numerator)], fontSize: fontSize * 0.88, textColor: color)
            Rectangle()
                .fill(color.opacity(0.8))
                .frame(height: 1)
            RichContentView(blocks: [.paragraph(denominator)], fontSize: fontSize * 0.88, textColor: color)
        }
        .fixedSize(horizontal: true, vertical: true)
    }
}

private struct NativeRichTableView: View {
    let headers: [RichTableCell]
    let rows: [[RichTableCell]]
    let fontSize: CGFloat

    var body: some View {
        ScrollView(.horizontal, showsIndicators: true) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                if !headers.isEmpty {
                    GridRow {
                        ForEach(Array(headers.enumerated()), id: \.offset) { _, cell in
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: .primary)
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
                            RichContentView(blocks: [.paragraph(cell.content)], fontSize: fontSize, textColor: .primary)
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
