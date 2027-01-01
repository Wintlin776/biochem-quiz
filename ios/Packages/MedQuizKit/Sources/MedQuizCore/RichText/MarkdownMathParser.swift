import Foundation

public enum MarkdownInline: Sendable, Equatable {
    case text(String)
    case bold([MarkdownInline])
    case italic([MarkdownInline])
    case code(String)
    case inlineMath(String)
    case link(label: String, url: String)
}

public struct MarkdownBlock: Sendable, Equatable, Identifiable {
    public enum Kind: Sendable, Equatable {
        case heading(level: Int, inlines: [MarkdownInline])
        case paragraph([MarkdownInline])
        case bulletList([[MarkdownInline]])
        case orderedList(start: Int, items: [[MarkdownInline]])
        case blockquote([MarkdownInline])
        case codeBlock(language: String?, code: String)
        case displayMath(String)
        case table(headers: [[MarkdownInline]], rows: [[[MarkdownInline]]])
        case divider
    }

    public let id: Int
    public let kind: Kind

    public init(id: Int, kind: Kind) {
        self.id = id
        self.kind = kind
    }
}

/// Streaming-safe Markdown + LaTeX AST parser for AI Tutor responses.
/// Every loop strictly advances its index so partial/unclosed streaming tokens never hang.
public enum MarkdownMathParser {
    public static func parse(_ raw: String) -> [MarkdownBlock] {
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalized.components(separatedBy: "\n")
        var blocks: [MarkdownBlock] = []
        var idx = 0

        func emit(_ kind: MarkdownBlock.Kind) {
            blocks.append(MarkdownBlock(id: blocks.count, kind: kind))
        }

        while idx < lines.count {
            let line = lines[idx]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                idx += 1
                continue
            }

            // Fenced code block ```...```
            if trimmed.hasPrefix("```") {
                let langRaw = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                let lang = langRaw.isEmpty ? nil : langRaw
                var codeLines: [String] = []
                idx += 1
                while idx < lines.count {
                    let cur = lines[idx]
                    if cur.trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                        idx += 1
                        break
                    }
                    codeLines.append(cur)
                    idx += 1
                }
                emit(.codeBlock(language: lang, code: codeLines.joined(separator: "\n")))
                continue
            }

            // Display math $$...$$ (single line or multi-line; safe if unclosed while streaming)
            if trimmed.hasPrefix("$$") {
                let afterOpen = String(trimmed.dropFirst(2))
                if let closeRange = afterOpen.range(of: "$$") {
                    let tex = String(afterOpen[..<closeRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !tex.isEmpty {
                        emit(.displayMath(tex))
                    }
                    let trailing = String(afterOpen[closeRange.upperBound...]).trimmingCharacters(in: .whitespaces)
                    if !trailing.isEmpty {
                        emit(.paragraph(parseInlines(trailing)))
                    }
                    idx += 1
                    continue
                }
                var mathLines: [String] = []
                if !afterOpen.trimmingCharacters(in: .whitespaces).isEmpty {
                    mathLines.append(afterOpen)
                }
                idx += 1
                while idx < lines.count {
                    let cur = lines[idx]
                    if let closeRange = cur.range(of: "$$") {
                        let before = String(cur[..<closeRange.lowerBound])
                        if !before.trimmingCharacters(in: .whitespaces).isEmpty {
                            mathLines.append(before)
                        }
                        idx += 1
                        break
                    }
                    mathLines.append(cur)
                    idx += 1
                }
                let tex = mathLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                if !tex.isEmpty {
                    emit(.displayMath(tex))
                }
                continue
            }

            // Display math \[...\]
            if trimmed.hasPrefix("\\[") {
                let afterOpen = String(trimmed.dropFirst(2))
                if let closeRange = afterOpen.range(of: "\\]") {
                    let tex = String(afterOpen[..<closeRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !tex.isEmpty {
                        emit(.displayMath(tex))
                    }
                    idx += 1
                    continue
                }
                var mathLines: [String] = []
                if !afterOpen.trimmingCharacters(in: .whitespaces).isEmpty {
                    mathLines.append(afterOpen)
                }
                idx += 1
                while idx < lines.count {
                    let cur = lines[idx]
                    if let closeRange = cur.range(of: "\\]") {
                        let before = String(cur[..<closeRange.lowerBound])
                        if !before.trimmingCharacters(in: .whitespaces).isEmpty {
                            mathLines.append(before)
                        }
                        idx += 1
                        break
                    }
                    mathLines.append(cur)
                    idx += 1
                }
                let tex = mathLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                if !tex.isEmpty {
                    emit(.displayMath(tex))
                }
                continue
            }

            // Divider --- / *** / ___
            if isHorizontalRule(trimmed) {
                emit(.divider)
                idx += 1
                continue
            }

            // Heading # ... ######
            if let (level, text) = parseHeading(trimmed) {
                if !text.isEmpty {
                    emit(.heading(level: level, inlines: parseInlines(text)))
                }
                idx += 1
                continue
            }

            // Markdown pipe table (requires header line + separator line; partial single line falls through as paragraph)
            if trimmed.contains("|"), idx + 1 < lines.count, isTableSeparator(lines[idx + 1]) {
                let headerCells = splitTableRow(trimmed).map(parseInlines)
                idx += 2
                var dataRows: [[[MarkdownInline]]] = []
                while idx < lines.count {
                    let rowTrimmed = lines[idx].trimmingCharacters(in: .whitespaces)
                    if rowTrimmed.isEmpty || !rowTrimmed.contains("|") {
                        break
                    }
                    dataRows.append(splitTableRow(rowTrimmed).map(parseInlines))
                    idx += 1
                }
                if !headerCells.isEmpty {
                    emit(.table(headers: headerCells, rows: dataRows))
                    continue
                }
            }

            // Blockquote > ...
            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while idx < lines.count {
                    let qt = lines[idx].trimmingCharacters(in: .whitespaces)
                    guard qt.hasPrefix(">") else { break }
                    let body = String(qt.dropFirst()).trimmingCharacters(in: .whitespaces)
                    quoteLines.append(body)
                    idx += 1
                }
                emit(.blockquote(parseInlines(quoteLines.joined(separator: "\n"))))
                continue
            }

            // Unordered list - / * / +
            if let firstItem = parseBulletItem(trimmed) {
                var items: [[MarkdownInline]] = [parseInlines(firstItem)]
                idx += 1
                while idx < lines.count {
                    let lt = lines[idx].trimmingCharacters(in: .whitespaces)
                    guard let nextItem = parseBulletItem(lt) else { break }
                    items.append(parseInlines(nextItem))
                    idx += 1
                }
                emit(.bulletList(items))
                continue
            }

            // Ordered list 1. ...
            if let (startNum, firstItem) = parseOrderedItem(trimmed) {
                var items: [[MarkdownInline]] = [parseInlines(firstItem)]
                idx += 1
                while idx < lines.count {
                    let lt = lines[idx].trimmingCharacters(in: .whitespaces)
                    guard let (_, nextItem) = parseOrderedItem(lt) else { break }
                    items.append(parseInlines(nextItem))
                    idx += 1
                }
                emit(.orderedList(start: startNum, items: items))
                continue
            }

            // Paragraph (collect consecutive plain lines until a block boundary)
            var paraLines: [String] = [line]
            idx += 1
            while idx < lines.count {
                let nextTrim = lines[idx].trimmingCharacters(in: .whitespaces)
                if nextTrim.isEmpty ||
                    nextTrim.hasPrefix("```") ||
                    nextTrim.hasPrefix("$$") ||
                    nextTrim.hasPrefix("\\[") ||
                    nextTrim.hasPrefix(">") ||
                    isHorizontalRule(nextTrim) ||
                    parseHeading(nextTrim) != nil ||
                    parseBulletItem(nextTrim) != nil ||
                    parseOrderedItem(nextTrim) != nil ||
                    (nextTrim.contains("|") && idx + 1 < lines.count && isTableSeparator(lines[idx + 1])) {
                    break
                }
                paraLines.append(lines[idx])
                idx += 1
            }
            emit(.paragraph(parseInlines(paraLines.joined(separator: "\n"))))
        }

        return blocks
    }

    public static func parseInlines(_ input: String) -> [MarkdownInline] {
        var result: [MarkdownInline] = []
        var buffer = ""
        let chars = Array(input)
        var i = 0

        func flush() {
            if !buffer.isEmpty {
                result.append(.text(buffer))
                buffer = ""
            }
        }

        while i < chars.count {
            let ch = chars[i]

            // Escaped dollar or punctuation
            if ch == "\\", i + 1 < chars.count {
                let next = chars[i + 1]
                if next == "(" {
                    // Inline math \(...\)
                    if let closeIdx = findSequence(chars, target: ["\\", ")"], from: i + 2) {
                        let tex = String(chars[(i + 2)..<closeIdx]).trimmingCharacters(in: .whitespaces)
                        if !tex.isEmpty {
                            flush()
                            result.append(.inlineMath(tex))
                            i = closeIdx + 2
                            continue
                        }
                    }
                } else if next == "$" || next == "*" || next == "`" || next == "\\" {
                    buffer.append(next)
                    i += 2
                    continue
                }
            }

            // Inline code `...`
            if ch == "`" {
                if let closeIdx = findChar(chars, target: "`", from: i + 1) {
                    let code = String(chars[(i + 1)..<closeIdx])
                    flush()
                    result.append(.code(code))
                    i = closeIdx + 1
                    continue
                }
                buffer.append(ch)
                i += 1
                continue
            }

            // Inline math $...$ (skip $$ and space-padded currency)
            if ch == "$", i + 1 < chars.count, chars[i + 1] != "$", !chars[i + 1].isWhitespace {
                if let closeIdx = findClosingInlineDollar(chars, from: i + 1) {
                    let tex = String(chars[(i + 1)..<closeIdx]).trimmingCharacters(in: .whitespaces)
                    if !tex.isEmpty && !isPlainCurrencyAmount(tex) {
                        flush()
                        result.append(.inlineMath(tex))
                        i = closeIdx + 1
                        continue
                    }
                }
                buffer.append(ch)
                i += 1
                continue
            }

            // Bold **...**
            if ch == "*", i + 1 < chars.count, chars[i + 1] == "*" {
                if let closeIdx = findSequence(chars, target: ["*", "*"], from: i + 2), closeIdx > i + 2 {
                    let inner = String(chars[(i + 2)..<closeIdx])
                    flush()
                    result.append(.bold(parseInlines(inner)))
                    i = closeIdx + 2
                    continue
                }
                buffer.append(ch)
                i += 1
                continue
            }

            // Italic *...*
            if ch == "*", i + 1 < chars.count, !chars[i + 1].isWhitespace {
                if let closeIdx = findSingleAsterisk(chars, from: i + 1), closeIdx > i + 1 {
                    let inner = String(chars[(i + 1)..<closeIdx])
                    flush()
                    result.append(.italic(parseInlines(inner)))
                    i = closeIdx + 1
                    continue
                }
                buffer.append(ch)
                i += 1
                continue
            }

            // Markdown link [label](https://...)
            if ch == "[", let closeBracket = findChar(chars, target: "]", from: i + 1),
               closeBracket + 1 < chars.count, chars[closeBracket + 1] == "(",
               let closeParen = findChar(chars, target: ")", from: closeBracket + 2) {
                let label = String(chars[(i + 1)..<closeBracket])
                let url = String(chars[(closeBracket + 2)..<closeParen]).trimmingCharacters(in: .whitespaces)
                if url.hasPrefix("https://") || url.hasPrefix("http://") {
                    flush()
                    result.append(.link(label: label, url: url))
                    i = closeParen + 1
                    continue
                }
            }

            buffer.append(ch)
            i += 1
        }
        flush()
        return result
    }

    // MARK: - Helpers

    private static func isHorizontalRule(_ trimmed: String) -> Bool {
        guard trimmed.count >= 3 else { return false }
        let stripped = trimmed.replacingOccurrences(of: " ", with: "")
        guard stripped.count >= 3 else { return false }
        let first = stripped.first!
        return (first == "-" || first == "*" || first == "_") && stripped.allSatisfy { $0 == first }
    }

    private static func parseHeading(_ trimmed: String) -> (Int, String)? {
        guard trimmed.hasPrefix("#") else { return nil }
        var level = 0
        for ch in trimmed {
            if ch == "#" { level += 1 } else { break }
        }
        guard level >= 1 && level <= 6 else { return nil }
        let rest = trimmed.dropFirst(level)
        guard rest.isEmpty || rest.first?.isWhitespace == true else { return nil }
        return (level, rest.trimmingCharacters(in: .whitespaces))
    }

    private static func parseBulletItem(_ trimmed: String) -> String? {
        guard trimmed.count >= 2 else { return nil }
        let first = trimmed.first!
        guard first == "-" || first == "*" || first == "+" else { return nil }
        let second = trimmed[trimmed.index(after: trimmed.startIndex)]
        guard second == " " || second == "\t" else { return nil }
        return String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
    }

    private static func parseOrderedItem(_ trimmed: String) -> (Int, String)? {
        var digits = ""
        var idx = trimmed.startIndex
        while idx < trimmed.endIndex, trimmed[idx].isASCII, trimmed[idx].isNumber {
            digits.append(trimmed[idx])
            idx = trimmed.index(after: idx)
        }
        guard !digits.isEmpty, idx < trimmed.endIndex, trimmed[idx] == "." else { return nil }
        let afterDot = trimmed.index(after: idx)
        guard afterDot < trimmed.endIndex, trimmed[afterDot].isWhitespace else { return nil }
        guard let num = Int(digits) else { return nil }
        let content = String(trimmed[afterDot...]).trimmingCharacters(in: .whitespaces)
        return (num, content)
    }

    private static func isTableSeparator(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|") && trimmed.contains("-") else { return false }
        let cells = splitTableRow(trimmed)
        guard !cells.isEmpty else { return false }
        return cells.allSatisfy { cell in
            let c = cell.trimmingCharacters(in: .whitespaces)
            guard !c.isEmpty else { return false }
            let core = c.trimmingCharacters(in: CharacterSet(charactersIn: ":"))
            return !core.isEmpty && core.allSatisfy { $0 == "-" }
        }
    }

    private static func splitTableRow(_ line: String) -> [String] {
        var s = line.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private static func findChar(_ chars: [Character], target: Character, from start: Int) -> Int? {
        var idx = start
        while idx < chars.count {
            if chars[idx] == target { return idx }
            idx += 1
        }
        return nil
    }

    private static func findSequence(_ chars: [Character], target: [Character], from start: Int) -> Int? {
        guard !target.isEmpty, chars.count >= target.count else { return nil }
        var idx = start
        while idx + target.count <= chars.count {
            if Array(chars[idx..<(idx + target.count)]) == target {
                return idx
            }
            idx += 1
        }
        return nil
    }

    private static func findClosingInlineDollar(_ chars: [Character], from start: Int) -> Int? {
        var idx = start
        while idx < chars.count {
            if chars[idx] == "\\", idx + 1 < chars.count {
                idx += 2
                continue
            }
            if chars[idx] == "$" {
                if idx > start && !chars[idx - 1].isWhitespace {
                    return idx
                }
                return nil
            }
            idx += 1
        }
        return nil
    }

    private static func findSingleAsterisk(_ chars: [Character], from start: Int) -> Int? {
        var idx = start
        while idx < chars.count {
            if chars[idx] == "*", !chars[idx - 1].isWhitespace {
                let isDouble = idx + 1 < chars.count && chars[idx + 1] == "*"
                if !isDouble { return idx }
                idx += 2
                continue
            }
            idx += 1
        }
        return nil
    }

    private static func isPlainCurrencyAmount(_ text: String) -> Bool {
        let stripped = text.trimmingCharacters(in: .whitespaces)
        guard !stripped.isEmpty else { return true }
        let allowed = CharacterSet(charactersIn: "0123456789.,")
        return stripped.unicodeScalars.allSatisfy { allowed.contains($0) }
    }
}
