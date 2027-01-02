import MedQuizCore
import MedQuizMath
import SwiftUI

/// Native SwiftUI renderer for streaming AI Tutor Markdown + LaTeX (`SwiftMath`, zero WKWebView).
struct MarkdownMathView: View {
    let blocks: [MarkdownBlock]
    var fontSize: CGFloat = 14
    var textColor: Color = ClinicalTheme.inkPrimaryColor

    init(_ markdown: String, fontSize: CGFloat = 14, textColor: Color = ClinicalTheme.inkPrimaryColor) {
        self.blocks = MarkdownMathParser.parse(markdown)
        self.fontSize = fontSize
        self.textColor = textColor
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(blocks) { block in
                switch block.kind {
                case .heading(let level, let inlines):
                    let scale: CGFloat = switch level {
                    case 1: 1.28
                    case 2: 1.18
                    case 3: 1.08
                    default: 1.02
                    }
                    inlineView(inlines, size: fontSize * scale, defaultWeight: .semibold, color: textColor)
                        .padding(.top, level <= 2 ? 6 : 3)

                case .paragraph(let inlines):
                    inlineView(inlines, size: fontSize, defaultWeight: .regular, color: textColor)

                case .bulletList(let items):
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                            HStack(alignment: .firstTextBaseline, spacing: 7) {
                                Text("•")
                                    .font(.system(size: fontSize, weight: .bold))
                                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                                inlineView(item, size: fontSize, defaultWeight: .regular, color: textColor)
                            }
                        }
                    }

                case .orderedList(let start, let items):
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array(items.enumerated()), id: \.offset) { idx, item in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(start + idx).")
                                    .font(.system(size: fontSize).monospacedDigit())
                                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                                inlineView(item, size: fontSize, defaultWeight: .regular, color: textColor)
                            }
                        }
                    }

                case .blockquote(let inlines):
                    HStack(alignment: .top, spacing: 10) {
                        Rectangle()
                            .fill(ClinicalTheme.accentColor.opacity(0.65))
                            .frame(width: 2)
                        inlineView(inlines, size: max(12.5, fontSize - 0.5), defaultWeight: .regular, color: ClinicalTheme.inkSecondaryColor)
                    }
                    .padding(.vertical, 2)

                case .codeBlock(let lang, let code):
                    VStack(alignment: .leading, spacing: 4) {
                        if let lang, !lang.isEmpty {
                            Text(lang)
                                .font(.caption2.monospaced())
                                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                        }
                        ScrollView(.horizontal, showsIndicators: false) {
                            Text(code)
                                .font(.system(size: max(12, fontSize - 1.5), design: .monospaced))
                                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                                .textSelection(.enabled)
                        }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(ClinicalTheme.canvasColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                            .stroke(ClinicalTheme.hairlineColor, lineWidth: 0.75)
                    )

                case .displayMath(let tex):
                    ScrollView(.horizontal, showsIndicators: false) {
                        MathFormulaView(tex, fontSize: fontSize + 2, mode: .display, preprocessChemistry: true, color: textColor)
                            .padding(.vertical, 4)
                    }
                    .frame(maxWidth: .infinity)

                case .table(let headers, let rows):
                    markdownTableView(headers: headers, rows: rows)

                case .divider:
                    ClinicalHairline()
                        .padding(.vertical, 2)
                }
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func inlineView(
        _ inlines: [MarkdownInline],
        size: CGFloat,
        defaultWeight: Font.Weight,
        color: Color
    ) -> some View {
        let hasMath = containsInlineMath(inlines)
        if hasMath {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(splitSegments(inlines).enumerated()), id: \.offset) { _, seg in
                    switch seg {
                    case .attributed(let runs):
                        Text(buildAttributed(runs, baseSize: size, weight: defaultWeight, isItalic: false, color: color))
                            .lineSpacing(3)
                            .fixedSize(horizontal: false, vertical: true)
                    case .math(let tex):
                        ScrollView(.horizontal, showsIndicators: false) {
                            MathFormulaView(tex, fontSize: size + 1, mode: .text, preprocessChemistry: true, color: color)
                                .padding(.vertical, 1)
                        }
                    }
                }
            }
        } else {
            Text(buildAttributed(inlines, baseSize: size, weight: defaultWeight, isItalic: false, color: color))
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private enum InlineSegment {
        case attributed([MarkdownInline])
        case math(String)
    }

    private func containsInlineMath(_ inlines: [MarkdownInline]) -> Bool {
        for item in inlines {
            switch item {
            case .inlineMath: return true
            case .bold(let c), .italic(let c):
                if containsInlineMath(c) { return true }
            default: break
            }
        }
        return false
    }

    private func splitSegments(_ inlines: [MarkdownInline]) -> [InlineSegment] {
        var flat: [MarkdownInline] = []
        func flatten(_ list: [MarkdownInline], wrapBold: Bool = false, wrapItalic: Bool = false) {
            for item in list {
                switch item {
                case .inlineMath(let tex):
                    flat.append(.inlineMath(tex))
                case .bold(let children):
                    if containsInlineMath(children) {
                        flatten(children, wrapBold: true, wrapItalic: wrapItalic)
                    } else {
                        flat.append(wrapItalic ? .italic([.bold(children)]) : .bold(children))
                    }
                case .italic(let children):
                    if containsInlineMath(children) {
                        flatten(children, wrapBold: wrapBold, wrapItalic: true)
                    } else {
                        flat.append(wrapBold ? .bold([.italic(children)]) : .italic(children))
                    }
                default:
                    if wrapBold && wrapItalic { flat.append(.bold([.italic([item])])) }
                    else if wrapBold { flat.append(.bold([item])) }
                    else if wrapItalic { flat.append(.italic([item])) }
                    else { flat.append(item) }
                }
            }
        }
        flatten(inlines)

        var segments: [InlineSegment] = []
        var buffer: [MarkdownInline] = []
        func flush() {
            if !buffer.isEmpty {
                segments.append(.attributed(buffer))
                buffer.removeAll(keepingCapacity: true)
            }
        }
        for item in flat {
            if case .inlineMath(let tex) = item {
                flush()
                segments.append(.math(tex))
            } else {
                buffer.append(item)
            }
        }
        flush()
        return segments
    }

    private func buildAttributed(
        _ inlines: [MarkdownInline],
        baseSize: CGFloat,
        weight: Font.Weight,
        isItalic: Bool,
        color: Color
    ) -> AttributedString {
        var out = AttributedString()
        for item in inlines {
            switch item {
            case .text(let s):
                var chunk = AttributedString(s)
                var font = Font.system(size: baseSize, weight: weight)
                if isItalic { font = font.italic() }
                chunk.font = font
                chunk.foregroundColor = color
                out.append(chunk)
            case .bold(let children):
                out.append(buildAttributed(children, baseSize: baseSize, weight: .semibold, isItalic: isItalic, color: color))
            case .italic(let children):
                out.append(buildAttributed(children, baseSize: baseSize, weight: weight, isItalic: true, color: color))
            case .code(let code):
                var chunk = AttributedString(" \(code) ")
                chunk.font = .system(size: max(12, baseSize - 1), design: .monospaced)
                chunk.backgroundColor = ClinicalTheme.subtleColor
                chunk.foregroundColor = color
                out.append(chunk)
            case .link(let label, let rawURL):
                var chunk = AttributedString(label)
                chunk.font = .system(size: baseSize, weight: weight)
                chunk.foregroundColor = ClinicalTheme.accentColor
                if let url = URL(string: rawURL) {
                    chunk.link = url
                }
                out.append(chunk)
            case .inlineMath(let tex):
                var chunk = AttributedString(tex)
                chunk.font = .system(size: baseSize, design: .serif).italic()
                chunk.foregroundColor = color
                out.append(chunk)
            }
        }
        return out
    }

    private func markdownTableView(headers: [[MarkdownInline]], rows: [[[MarkdownInline]]]) -> some View {
        let cellSize = max(12, fontSize - 1.5)
        return ScrollView(.horizontal, showsIndicators: true) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                if !headers.isEmpty {
                    GridRow {
                        ForEach(Array(headers.enumerated()), id: \.offset) { _, cell in
                            inlineView(cell, size: cellSize, defaultWeight: .semibold, color: ClinicalTheme.inkPrimaryColor)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(minWidth: 84, alignment: .leading)
                                .background(ClinicalTheme.surfaceTintColor)
                                .overlay(Rectangle().stroke(ClinicalTheme.hairlineColor, lineWidth: 0.5))
                        }
                    }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { rIdx, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            inlineView(cell, size: cellSize, defaultWeight: .regular, color: ClinicalTheme.inkPrimaryColor)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(minWidth: 84, maxWidth: 240, alignment: .leading)
                                .background(rIdx.isMultiple(of: 2) ? ClinicalTheme.paperColor : ClinicalTheme.surfaceTintColor.opacity(0.55))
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
