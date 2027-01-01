import Foundation

public struct RichTableCell: Sendable, Equatable {
    public let content: [RichInline]
    public let colSpan: Int
    public let rowSpan: Int

    public init(content: [RichInline], colSpan: Int = 1, rowSpan: Int = 1) {
        self.content = content
        self.colSpan = max(1, colSpan)
        self.rowSpan = max(1, rowSpan)
    }
}

public indirect enum RichInline: Sendable, Equatable {
    case text(String)
    case bold([RichInline])
    case italic([RichInline])
    case `subscript`([RichInline])
    case superscript([RichInline])
    case lineBreak
    case fraction(numerator: [RichInline], denominator: [RichInline])
    case latex(String)
}

public enum RichBlock: Sendable, Equatable {
    case paragraph([RichInline])
    case orderedList([[RichInline]])
    case table(headers: [RichTableCell], rows: [[RichTableCell]])
}

/// Whitelist HTML parser tailored for the 5-course medical question bank.
/// Any unrecognized `<...` sequence (such as `<10kD`, `<pI`, `IgG<2 g/L`, `<70`)
/// is preserved verbatim as literal text.
public enum QuestionHTMLParser {
    private static let allowedTags: Set<String> = [
        "sub", "sup", "i", "em", "strong", "b", "br",
        "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "span",
    ]

    private enum Token: Sendable {
        case text(String)
        case openTag(name: String, attributes: [String: String], selfClosing: Bool)
        case closeTag(name: String)
    }

    public static func parse(_ raw: String) -> [RichBlock] {
        guard !raw.isEmpty else { return [] }
        let tokens = tokenize(raw)
        var cursor = 0
        var blocks: [RichBlock] = []
        var currentInlines: [RichInline] = []

        func flushParagraph() {
            let normalized = collapseEmptyParagraph(currentInlines)
            if !normalized.isEmpty {
                blocks.append(.paragraph(normalized))
            }
            currentInlines.removeAll(keepingCapacity: true)
        }

        while cursor < tokens.count {
            let token = tokens[cursor]
            switch token {
            case .openTag(let name, _, _) where name == "table":
                flushParagraph()
                let tableBlock = parseTable(tokens: tokens, cursor: &cursor)
                blocks.append(tableBlock)
            case .openTag(let name, _, _) where name == "ol":
                flushParagraph()
                let listBlock = parseOrderedList(tokens: tokens, cursor: &cursor)
                blocks.append(listBlock)
            case .openTag(let name, _, _) where name == "br":
                cursor += 1
                // Split into a new paragraph when adjacent to block boundaries or explicit breaks.
                flushParagraph()
            case .closeTag(let name) where name == "table" || name == "ol" || name == "thead" || name == "tbody" || name == "tr" || name == "td" || name == "th" || name == "li":
                cursor += 1
            default:
                let inlines = parseInline(tokens: tokens, cursor: &cursor, stopAt: [])
                if !inlines.isEmpty {
                    currentInlines.append(contentsOf: inlines)
                }
            }
        }
        flushParagraph()
        return blocks
    }

    public static func plainText(from blocks: [RichBlock]) -> String {
        blocks.map { block in
            switch block {
            case .paragraph(let inlines):
                return plainText(from: inlines)
            case .orderedList(let items):
                return items.enumerated().map { "\($0.offset + 1). \(plainText(from: $0.element))" }.joined(separator: "\n")
            case .table(let headers, let rows):
                let headerLine = headers.map { plainText(from: $0.content) }.joined(separator: " | ")
                let bodyLines = rows.map { row in row.map { plainText(from: $0.content) }.joined(separator: " | ") }
                return ([headerLine] + bodyLines).filter { !$0.isEmpty }.joined(separator: "\n")
            }
        }.filter { !$0.isEmpty }.joined(separator: "\n")
    }

    public static func plainText(from inlines: [RichInline]) -> String {
        inlines.map { inline in
            switch inline {
            case .text(let s): return s
            case .bold(let children), .italic(let children), .subscript(let children), .superscript(let children):
                return plainText(from: children)
            case .lineBreak:
                return "\n"
            case .fraction(let num, let den):
                return "(\(plainText(from: num)))/(\(plainText(from: den)))"
            case .latex(let expr):
                return expr
            }
        }.joined()
    }

    /// Converts rich quiz HTML into clean Markdown/text for Gemini context (`ai-tutor.js` parity).
    public static func readableMarkdown(from html: String) -> String {
        guard !html.isEmpty else { return "" }
        let blocks = parse(html)
        let rendered = blocks.map { block in
            switch block {
            case .paragraph(let inlines):
                return markdownInlines(inlines)
            case .orderedList(let items):
                return items.enumerated()
                    .map { "\($0.offset + 1). \(markdownInlines($0.element))" }
                    .joined(separator: "\n")
            case .table(let headers, let rows):
                let allRows = (headers.isEmpty ? [] : [headers]) + rows
                guard let first = allRows.first else { return "" }
                let maxCols = max(1, allRows.map(\.count).max() ?? first.count)
                func rowLine(_ cells: [RichTableCell]) -> String {
                    let vals = (0..<maxCols).map { idx -> String in
                        guard idx < cells.count else { return "" }
                        return markdownInlines(cells[idx].content)
                            .replacingOccurrences(of: "\n", with: " ")
                            .trimmingCharacters(in: .whitespaces)
                    }
                    return "| " + vals.joined(separator: " | ") + " |"
                }
                var lines = [rowLine(first)]
                lines.append("| " + Array(repeating: "---", count: maxCols).joined(separator: " | ") + " |")
                for r in allRows.dropFirst() {
                    lines.append(rowLine(r))
                }
                return lines.joined(separator: "\n")
            }
        }.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return rendered.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func markdownInlines(_ inlines: [RichInline]) -> String {
        inlines.map { inline in
            switch inline {
            case .text(let s): return s
            case .bold(let c): return "**\(markdownInlines(c))**"
            case .italic(let c): return "*\(markdownInlines(c))*"
            case .subscript(let c): return "_\(markdownInlines(c))"
            case .superscript(let c): return "^\(markdownInlines(c))"
            case .lineBreak: return "\n"
            case .fraction(let num, let den):
                return "(\(markdownInlines(num).trimmingCharacters(in: .whitespaces))) / (\(markdownInlines(den).trimmingCharacters(in: .whitespaces)))"
            case .latex(let expr): return "$\(expr)$"
            }
        }.joined()
    }

    // MARK: - Block Parsers

    private static func parseTable(tokens: [Token], cursor: inout Int) -> RichBlock {
        cursor += 1 // consume <table>
        var headers: [RichTableCell] = []
        var rows: [[RichTableCell]] = []
        var inThead = false

        while cursor < tokens.count {
            switch tokens[cursor] {
            case .closeTag(let name) where name == "table":
                cursor += 1
                return .table(headers: headers, rows: rows)
            case .openTag(let name, _, _) where name == "thead":
                inThead = true
                cursor += 1
            case .closeTag(let name) where name == "thead":
                inThead = false
                cursor += 1
            case .openTag(let name, _, _) where name == "tbody":
                inThead = false
                cursor += 1
            case .closeTag(let name) where name == "tbody":
                cursor += 1
            case .openTag(let name, _, _) where name == "tr":
                let (cells, isHeaderRow) = parseTableRow(tokens: tokens, cursor: &cursor, defaultHeader: inThead)
                if !cells.isEmpty {
                    if isHeaderRow && headers.isEmpty {
                        headers = cells
                    } else {
                        rows.append(cells)
                    }
                }
            default:
                cursor += 1
            }
        }
        return .table(headers: headers, rows: rows)
    }

    private static func parseTableRow(
        tokens: [Token],
        cursor: inout Int,
        defaultHeader: Bool
    ) -> ([RichTableCell], Bool) {
        cursor += 1 // consume <tr>
        var cells: [RichTableCell] = []
        var sawTh = false

        while cursor < tokens.count {
            switch tokens[cursor] {
            case .closeTag(let name) where name == "tr":
                cursor += 1
                return (cells, defaultHeader || sawTh)
            case .openTag(let name, let attrs, _) where name == "th" || name == "td":
                if name == "th" { sawTh = true }
                let colSpan = Int(attrs["colspan"] ?? "") ?? 1
                let rowSpan = Int(attrs["rowspan"] ?? "") ?? 1
                cursor += 1
                let content = parseInline(tokens: tokens, cursor: &cursor, stopAt: [name, "tr", "table", "thead", "tbody"])
                if cursor < tokens.count, case .closeTag(let closeName) = tokens[cursor], closeName == name {
                    cursor += 1
                }
                cells.append(RichTableCell(content: trimInlines(content), colSpan: colSpan, rowSpan: rowSpan))
            default:
                cursor += 1
            }
        }
        return (cells, defaultHeader || sawTh)
    }

    private static func parseOrderedList(tokens: [Token], cursor: inout Int) -> RichBlock {
        cursor += 1 // consume <ol>
        var items: [[RichInline]] = []

        while cursor < tokens.count {
            switch tokens[cursor] {
            case .closeTag(let name) where name == "ol":
                cursor += 1
                return .orderedList(items)
            case .openTag(let name, _, _) where name == "li":
                cursor += 1
                let content = parseInline(tokens: tokens, cursor: &cursor, stopAt: ["li", "ol"])
                if cursor < tokens.count, case .closeTag(let closeName) = tokens[cursor], closeName == "li" {
                    cursor += 1
                }
                let trimmed = trimInlines(content)
                if !trimmed.isEmpty {
                    items.append(trimmed)
                }
            default:
                cursor += 1
            }
        }
        return .orderedList(items)
    }

    // MARK: - Inline Parser

    private static func parseInline(
        tokens: [Token],
        cursor: inout Int,
        stopAt: Set<String>
    ) -> [RichInline] {
        var result: [RichInline] = []

        while cursor < tokens.count {
            let token = tokens[cursor]
            switch token {
            case .text(let s):
                cursor += 1
                appendTextPreservingNewlines(s, to: &result)
            case .closeTag(let name):
                if stopAt.contains(name) {
                    return result
                }
                cursor += 1
            case .openTag(let name, let attrs, let selfClosing):
                if stopAt.contains(name) && name != "span" {
                    return result
                }
                // Stop before block-level elements so outer loop flushes paragraph.
                if (name == "table" || name == "ol") && stopAt.isEmpty {
                    return result
                }
                if name == "br" {
                    if stopAt.isEmpty {
                        return result
                    }
                    cursor += 1
                    result.append(.lineBreak)
                    continue
                }
                if selfClosing {
                    cursor += 1
                    continue
                }

                cursor += 1
                if name == "span" {
                    let classes = Set((attrs["class"] ?? "").split(whereSeparator: \.isWhitespace).map(String.init))
                    let children = parseInline(tokens: tokens, cursor: &cursor, stopAt: ["span"])
                    consumeCloseTag("span", tokens: tokens, cursor: &cursor)

                    if classes.contains("math") {
                        let latex = ChemLatexPreprocessor.latexFromMathInlines(children)
                        if !latex.isEmpty {
                            result.append(.latex(latex))
                        } else {
                            result.append(contentsOf: children)
                        }
                    } else if classes.contains("frac") {
                        let (num, den) = extractFractionParts(from: children)
                        if !num.isEmpty || !den.isEmpty {
                            result.append(.fraction(numerator: num, denominator: den))
                        } else {
                            result.append(contentsOf: children)
                        }
                    } else if classes.contains("num") {
                        result.append(contentsOf: [
                            .text("__NUM_START__"),
                        ] + children + [
                            .text("__NUM_END__"),
                        ])
                    } else if classes.contains("den") {
                        result.append(contentsOf: [
                            .text("__DEN_START__"),
                        ] + children + [
                            .text("__DEN_END__"),
                        ])
                    } else {
                        result.append(contentsOf: children)
                    }
                    continue
                }

                let children = parseInline(tokens: tokens, cursor: &cursor, stopAt: [name])
                consumeCloseTag(name, tokens: tokens, cursor: &cursor)
                guard !children.isEmpty else { continue }

                switch name {
                case "sub":
                    result.append(.subscript(children))
                case "sup":
                    result.append(.superscript(children))
                case "i", "em":
                    result.append(.italic(children))
                case "strong", "b":
                    result.append(.bold(children))
                default:
                    result.append(contentsOf: children)
                }
            }
        }
        return result
    }

    private static func extractFractionParts(from inlines: [RichInline]) -> ([RichInline], [RichInline]) {
        enum Mode { case none, num, den }
        var mode: Mode = .none
        var num: [RichInline] = []
        var den: [RichInline] = []

        for item in inlines {
            if case .text(let s) = item {
                if s == "__NUM_START__" { mode = .num; continue }
                if s == "__NUM_END__" { mode = .none; continue }
                if s == "__DEN_START__" { mode = .den; continue }
                if s == "__DEN_END__" { mode = .none; continue }
            }
            switch mode {
            case .num: num.append(item)
            case .den: den.append(item)
            case .none: break
            }
        }
        return (trimInlines(num), trimInlines(den))
    }

    private static func consumeCloseTag(_ name: String, tokens: [Token], cursor: inout Int) {
        if cursor < tokens.count, case .closeTag(let closeName) = tokens[cursor], closeName == name {
            cursor += 1
        }
    }

    private static func appendTextPreservingNewlines(_ text: String, to target: inout [RichInline]) {
        guard !text.isEmpty else { return }
        let parts = text.split(separator: "\n", omittingEmptySubsequences: false)
        for (idx, part) in parts.enumerated() {
            if idx > 0 {
                target.append(.lineBreak)
            }
            if !part.isEmpty {
                target.append(.text(String(part)))
            }
        }
    }

    private static func collapseEmptyParagraph(_ inlines: [RichInline]) -> [RichInline] {
        let trimmed = trimInlines(inlines)
        guard !trimmed.isEmpty else { return [] }
        if trimmed.allSatisfy({
            if case .lineBreak = $0 { return true }
            if case .text(let s) = $0 { return s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            return false
        }) {
            return []
        }
        return trimmed
    }

    private static func trimInlines(_ inlines: [RichInline]) -> [RichInline] {
        var result = inlines
        while let first = result.first {
            if case .text(let s) = first {
                let trimmed = s.drop(while: { $0.isWhitespace })
                if trimmed.isEmpty {
                    result.removeFirst()
                } else {
                    result[0] = .text(String(trimmed))
                    break
                }
            } else {
                break
            }
        }
        while let last = result.last {
            if case .text(let s) = last {
                var copy = s
                while let ch = copy.last, ch.isWhitespace { copy.removeLast() }
                if copy.isEmpty {
                    result.removeLast()
                } else {
                    result[result.count - 1] = .text(copy)
                    break
                }
            } else {
                break
            }
        }
        return result
    }

    // MARK: - Whitelist Tokenizer

    private static func tokenize(_ input: String) -> [Token] {
        var tokens: [Token] = []
        var textBuffer = ""
        let chars = Array(input)
        var i = 0

        func flushText() {
            if !textBuffer.isEmpty {
                tokens.append(.text(decodeHTMLEntities(textBuffer)))
                textBuffer.removeAll(keepingCapacity: true)
            }
        }

        while i < chars.count {
            if chars[i] == "<", let parsed = tryParseTag(chars: chars, start: i) {
                flushText()
                tokens.append(parsed.token)
                i = parsed.nextIndex
            } else {
                textBuffer.append(chars[i])
                i += 1
            }
        }
        flushText()
        return tokens
    }

    private static func tryParseTag(chars: [Character], start: Int) -> (token: Token, nextIndex: Int)? {
        var i = start + 1
        guard i < chars.count else { return nil }

        let isClosing = chars[i] == "/"
        if isClosing {
            i += 1
            guard i < chars.count else { return nil }
        }

        // Tag names must start with ASCII letter; this immediately preserves `<10kD`, `<2`, `< 5`.
        guard let first = chars[i].asciiValue, (first >= 65 && first <= 90) || (first >= 97 && first <= 122) else {
            return nil
        }

        let nameStart = i
        while i < chars.count, let ascii = chars[i].asciiValue,
              (ascii >= 65 && ascii <= 90) || (ascii >= 97 && ascii <= 122) || (ascii >= 48 && ascii <= 57) {
            i += 1
        }
        let rawName = String(chars[nameStart..<i]).lowercased()
        guard allowedTags.contains(rawName) else {
            return nil
        }

        // Find closing `>` respecting quoted attribute values.
        var quote: Character?
        let attrStart = i
        var foundEnd: Int?
        while i < chars.count {
            let ch = chars[i]
            if let activeQuote = quote {
                if ch == activeQuote { quote = nil }
            } else {
                if ch == "\"" || ch == "'" {
                    quote = ch
                } else if ch == ">" {
                    foundEnd = i
                    break
                } else if ch == "<" {
                    // Unclosed `<pI` style text followed by another tag -> treat as literal.
                    return nil
                }
            }
            i += 1
        }
        guard let endIdx = foundEnd else { return nil }

        if isClosing {
            let trailing = String(chars[attrStart..<endIdx]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard trailing.isEmpty else { return nil }
            return (.closeTag(name: rawName), endIdx + 1)
        }

        var attrSlice = String(chars[attrStart..<endIdx]).trimmingCharacters(in: .whitespacesAndNewlines)
        var selfClosing = false
        if attrSlice.hasSuffix("/") {
            selfClosing = true
            attrSlice.removeLast()
        }
        let attrs = parseAttributes(attrSlice)
        return (.openTag(name: rawName, attributes: attrs, selfClosing: selfClosing), endIdx + 1)
    }

    private static func parseAttributes(_ raw: String) -> [String: String] {
        guard !raw.isEmpty else { return [:] }
        var attrs: [String: String] = [:]
        let chars = Array(raw)
        var i = 0

        while i < chars.count {
            while i < chars.count && chars[i].isWhitespace { i += 1 }
            guard i < chars.count else { break }

            let keyStart = i
            while i < chars.count && !chars[i].isWhitespace && chars[i] != "=" { i += 1 }
            let key = String(chars[keyStart..<i]).lowercased()
            while i < chars.count && chars[i].isWhitespace { i += 1 }
            guard i < chars.count, chars[i] == "=" else {
                if !key.isEmpty { attrs[key] = "" }
                continue
            }
            i += 1
            while i < chars.count && chars[i].isWhitespace { i += 1 }
            guard i < chars.count else { break }

            let value: String
            if chars[i] == "\"" || chars[i] == "'" {
                let quote = chars[i]
                i += 1
                let valStart = i
                while i < chars.count && chars[i] != quote { i += 1 }
                value = String(chars[valStart..<i])
                if i < chars.count { i += 1 }
            } else {
                let valStart = i
                while i < chars.count && !chars[i].isWhitespace { i += 1 }
                value = String(chars[valStart..<i])
            }
            if !key.isEmpty {
                attrs[key] = decodeHTMLEntities(value)
            }
        }
        return attrs
    }

    public static func decodeHTMLEntities(_ input: String) -> String {
        guard input.contains("&") else { return input }
        var out = ""
        out.reserveCapacity(input.count)
        var idx = input.startIndex

        while idx < input.endIndex {
            let ch = input[idx]
            if ch == "&", let semi = input[idx...].firstIndex(of: ";") {
                let entity = String(input[input.index(after: idx)..<semi])
                if entity.count <= 12, let replacement = resolveEntity(entity) {
                    out.append(replacement)
                    idx = input.index(after: semi)
                    continue
                }
            }
            out.append(ch)
            idx = input.index(after: idx)
        }
        return out
    }

    private static func resolveEntity(_ entity: String) -> String? {
        switch entity {
        case "lt": return "<"
        case "gt": return ">"
        case "amp": return "&"
        case "quot": return "\""
        case "apos", "#39": return "'"
        case "nbsp": return "\u{00A0}"
        case "minus": return "−"
        case "times": return "×"
        case "divide": return "÷"
        case "plusmn": return "±"
        case "le": return "≤"
        case "ge": return "≥"
        case "ne": return "≠"
        case "alpha": return "α"
        case "beta": return "β"
        case "gamma": return "γ"
        case "delta": return "δ"
        case "Delta": return "Δ"
        case "mu": return "μ"
        default:
            if entity.hasPrefix("#x") || entity.hasPrefix("#X"),
               let scalarVal = UInt32(entity.dropFirst(2), radix: 16),
               let scalar = UnicodeScalar(scalarVal) {
                return String(scalar)
            }
            if entity.hasPrefix("#"),
               let scalarVal = UInt32(entity.dropFirst(), radix: 10),
               let scalar = UnicodeScalar(scalarVal) {
                return String(scalar)
            }
            return nil
        }
    }
}
