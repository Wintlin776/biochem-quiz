import MedQuizCore
@testable import MedQuizMath
import SwiftMath
import Testing

@Suite("MedQuizMath + SwiftMath Native LaTeX")
struct MedQuizMathTests {
    @Test("Preprocesses chemistry \\ce{} notation into valid SwiftMath LaTeX")
    func chemistryPreprocessing() {
        let h2o = ChemLatexPreprocessor.preprocess(#"\ce{H2O}"#)
        #expect(h2o == #"\mathrm{H}_{2}\mathrm{O}"#)

        let reaction = ChemLatexPreprocessor.preprocess(#"\ce{ATP + H2O <=> ADP + Pi}"#)
        #expect(reaction.contains(#"\rightleftharpoons"#))
        #expect(reaction.contains(#"\mathrm{H}_{2}\mathrm{O}"#))

        let ion = ChemLatexPreprocessor.preprocess(#"\ce{Ca^2+}"#)
        #expect(ion == #"\mathrm{Ca}^{2+}"#)

        for expr in [
            #"v = \frac{V_{\max}[S]}{K_m + [S]}"#,
            #"\mathrm{pH} = \mathrm{p}K_a + \log \frac{[\mathrm{A}^-]}{[\mathrm{HA}]}"#,
            #"\Delta G = \Delta H - T\Delta S"#,
            #"\ce{ATP + H2O <=> ADP + Pi}"#,
            #"\ce{C6H12O6 + 6 O2 -> 6 CO2 + 6 H2O}"#,
        ] {
            let check = MathFormulaRenderer.validateLatex(expr)
            #expect(check.valid, "Expected SwiftMath to parse '\(expr)', prepared='\(check.latex)', err=\(check.errorMessage ?? "nil")")
        }
    }

    @Test("Michaelis-Menten HTML from ch02-b1-088 parses to valid SwiftMath LaTeX")
    func michaelisMentenFromHTML() {
        let html = #"<span class="math">v = <span class="frac"><span class="num">V<sub>max</sub>[S]</span><span class="den">K<sub>m</sub> + [S]</span></span></span>"#
        let blocks = QuestionHTMLParser.parse(html)
        guard case .paragraph(let inlines) = blocks.first,
              case .latex(let expr) = inlines.first else {
            Issue.record("Expected latex inline from Michaelis-Menten HTML")
            return
        }
        let check = MathFormulaRenderer.validateLatex(expr, preprocessChemistry: false)
        #expect(check.valid, "SwiftMath failed on '\(expr)': \(check.errorMessage ?? "nil")")
    }
}
