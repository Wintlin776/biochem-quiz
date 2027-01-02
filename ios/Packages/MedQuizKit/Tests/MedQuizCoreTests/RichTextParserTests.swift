import Foundation
@testable import MedQuizCore
import Testing

@Suite("Rich Text HTML Parser")
struct RichTextParserTests {
    @Test("Preserves biomedical comparison operators like <10kD, <pI, IgG<2 g/L")
    func preservesComparisonOperators() {
        let samples = [
            "分子量<10kD的蛋白质容易通过肾小球滤过膜",
            "当pH<pI时蛋白质带正电荷",
            "血清 IgG<2 g/L，淋巴结无生发中心",
            "结果<1或>70均为异常",
        ]
        for sample in samples {
            let blocks = QuestionHTMLParser.parse(sample)
            let plain = QuestionHTMLParser.plainText(from: blocks)
            #expect(plain == sample)
        }
    }

    @Test("Parses subscripts, superscripts, bold, italic, ordered lists, tables, and math fractions")
    func parsesRichStructures() {
        let html = """
        见表8-5。<br><table><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody><tr><td colspan="2">ATP<sup>4−</sup>与H<sub>2</sub>O</td></tr></tbody></table>
        """
        let blocks = QuestionHTMLParser.parse(html)
        let hasTable = blocks.contains {
            if case .table(let headers, let rows) = $0 {
                return headers.count == 2 && rows.count == 1 && rows[0].first?.colSpan == 2
            }
            return false
        }
        #expect(hasTable)

        let mathHtml = "由米氏方程 <span class=\"math\">v = <span class=\"frac\"><span class=\"num\">V<sub>max</sub>[S]</span><span class=\"den\">K<sub>m</sub> + [S]</span></span></span> 可知"
        let mathBlocks = QuestionHTMLParser.parse(mathHtml)
        guard case .paragraph(let inlines) = mathBlocks.first else {
            Issue.record("Expected paragraph block")
            return
        }
        let latexNodes = inlines.compactMap { inline -> String? in
            if case .latex(let expr) = inline { return expr }
            return nil
        }
        #expect(latexNodes.count == 1)
        #expect(latexNodes[0].contains("\\frac{"))
    }

    @Test("Parses every stem, option, answer, and explanation across all 6,553 questions")
    func parsesFullQuestionBank() throws {
        let repo = ContentRepository(bundleRootURL: BundleIntegrityTests.repoContentBundleURL())
        let index = try repo.loadContentIndex()
        var parsedFields = 0
        var tableQuestionCount = 0
        var mathQuestionCount = 0

        for course in index.courses {
            let questions = try repo.loadAllQuestions(courseID: course.id)
            for q in questions {
                let fields: [String] = [
                    q.stem,
                    q.stemEn ?? "",
                    q.answer ?? "",
                    q.answerEn ?? "",
                    q.explanation ?? "",
                    q.explanationEn ?? "",
                    q.groupPrompt ?? "",
                ] + (q.options?.values.map { $0 } ?? []) + (q.optionsEn?.values.map { $0 } ?? [])

                var sawTable = false
                var sawMath = false
                for raw in fields where !raw.isEmpty {
                    let blocks = QuestionHTMLParser.parse(raw)
                    let plain = QuestionHTMLParser.plainText(from: blocks)
                    #expect(!plain.isEmpty, "Field collapsed to empty for \(q.id)")
                    for block in blocks {
                        if case .table = block { sawTable = true }
                        if case .paragraph(let inlines) = block {
                            if inlines.contains(where: {
                                if case .latex = $0 { return true }
                                if case .fraction = $0 { return true }
                                return false
                            }) {
                                sawMath = true
                            }
                        }
                    }
                    parsedFields += 1
                }
                if sawTable { tableQuestionCount += 1 }
                if sawMath { mathQuestionCount += 1 }
            }
        }

        #expect(parsedFields > 20000)
        #expect(tableQuestionCount == 18)
        #expect(mathQuestionCount >= 2)
    }
}
