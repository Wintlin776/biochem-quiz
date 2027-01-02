import Foundation

/// Preprocesses biochemistry `\ce{...}` notation and parsed `<span class="math">` AST nodes
/// into clean LaTeX strings accepted by `SwiftMath`.
public enum ChemLatexPreprocessor {
    public static func preprocess(_ input: String) -> String {
        guard input.contains("\\ce{") else { return input }
        var output = ""
        output.reserveCapacity(input.count + 16)
        let chars = Array(input)
        var i = 0

        while i < chars.count {
            if chars[i] == "\\",
               i + 4 <= chars.count,
               chars[i + 1] == "c",
               chars[i + 2] == "e",
               chars[i + 3] == "{" {
                var depth = 1
                var j = i + 4
                while j < chars.count && depth > 0 {
                    if chars[j] == "{" { depth += 1 }
                    else if chars[j] == "}" { depth -= 1 }
                    j += 1
                }
                if depth == 0 {
                    let inner = String(chars[(i + 4)..<(j - 1)])
                    output.append(convertChemicalExpression(inner))
                    i = j
                    continue
                }
            }
            output.append(chars[i])
            i += 1
        }
        return output
    }

    public static func convertChemicalExpression(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }

        var expr = trimmed
        expr = expr.replacingOccurrences(of: "<=>", with: " \\rightleftharpoons ")
        expr = expr.replacingOccurrences(of: "<->", with: " \\leftrightarrow ")
        expr = expr.replacingOccurrences(of: "->", with: " \\rightarrow ")
        expr = expr.replacingOccurrences(of: "<-", with: " \\leftarrow ")

        let parts = expr.split(whereSeparator: \.isWhitespace).map(String.init)
        let convertedParts = parts.map { token -> String in
            if token == "+" || token == "-" || token.hasPrefix("\\") {
                return token
            }
            // Strip state qualifiers like (aq), (s), (l), (g) while preserving upright text
            return convertChemicalToken(token)
        }
        return convertedParts.joined(separator: " ")
    }

    private static func convertChemicalToken(_ token: String) -> String {
        // Standalone stoichiometric coefficient, e.g. `2` in `2 H2O`.
        if token.allSatisfy(\.isNumber) {
            return token
        }

        var result = ""
        let chars = Array(token)
        var i = 0
        var lastWasElementOrParen = false

        while i < chars.count {
            let ch = chars[i]
            if ch == "^" {
                i += 1
                var sup = ""
                if i < chars.count && chars[i] == "{" {
                    i += 1
                    while i < chars.count && chars[i] != "}" {
                        sup.append(chars[i])
                        i += 1
                    }
                    if i < chars.count { i += 1 }
                } else {
                    while i < chars.count && (chars[i].isNumber || chars[i] == "+" || chars[i] == "-") {
                        sup.append(chars[i])
                        i += 1
                    }
                }
                result.append("^{\(sup)}")
                lastWasElementOrParen = false
                continue
            }

            if ch == "_" {
                i += 1
                var sub = ""
                if i < chars.count && chars[i] == "{" {
                    i += 1
                    while i < chars.count && chars[i] != "}" {
                        sub.append(chars[i])
                        i += 1
                    }
                    if i < chars.count { i += 1 }
                } else {
                    while i < chars.count && chars[i].isNumber {
                        sub.append(chars[i])
                        i += 1
                    }
                }
                result.append("_{\(sub)}")
                lastWasElementOrParen = false
                continue
            }

            if ch.isLetter {
                var run = ""
                while i < chars.count && chars[i].isLetter {
                    run.append(chars[i])
                    i += 1
                }
                result.append("\\mathrm{\(run)}")
                lastWasElementOrParen = true
                continue
            }

            if ch.isNumber && lastWasElementOrParen {
                var digits = ""
                while i < chars.count && chars[i].isNumber {
                    digits.append(chars[i])
                    i += 1
                }
                result.append("_{\(digits)}")
                lastWasElementOrParen = false
                continue
            }

            if (ch == "+" || ch == "-") && i == chars.count - 1 {
                result.append("^{\(ch)}")
                i += 1
                continue
            }

            result.append(ch)
            lastWasElementOrParen = (ch == ")" || ch == "]")
            i += 1
        }
        return result
    }

    public static func latexFromMathInlines(_ inlines: [RichInline]) -> String {
        var parts: [String] = []
        for item in inlines {
            switch item {
            case .text(let s):
                parts.append(s)
            case .italic(let children):
                parts.append(latexFromMathInlines(children))
            case .bold(let children):
                parts.append("\\mathbf{\(latexFromMathInlines(children))}")
            case .subscript(let children):
                parts.append("_{\(latexFromMathInlines(children))}")
            case .superscript(let children):
                parts.append("^{\(latexFromMathInlines(children))}")
            case .fraction(let num, let den):
                parts.append("\\frac{\(latexFromMathInlines(num))}{\(latexFromMathInlines(den))}")
            case .latex(let expr):
                parts.append(expr)
            case .lineBreak:
                parts.append(" ")
            }
        }
        return parts.joined().trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
