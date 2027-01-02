import MedQuizCore
import MedQuizMath
import SwiftUI

/// Native `SwiftMath` LaTeX, `\ce{}` chemistry, biomedical tables, and literal comparison verifier.
struct FormulaLabView: View {
    @Environment(AppModel.self) private var appModel
    @State private var tableSample: Question?
    @State private var mathSample: Question?

    private let showcaseFormulas: [(title: String, latex: String)] = [
        ("米氏方程 (Michaelis–Menten)", #"v = \frac{V_{\max}[S]}{K_m + [S]}"#),
        ("缓冲方程 (Henderson–Hasselbalch)", #"\mathrm{pH} = \mathrm{p}K_a + \log\frac{[\mathrm{A}^-]}{[\mathrm{HA}]}"#),
        ("ATP 水解（\\ce{} 预处理）", #"\ce{ATP + H2O <=> ADP + Pi}"#),
        ("糖有氧氧化（\\ce{} 预处理）", #"\ce{C6H12O6 + 6 O2 -> 6 CO2 + 6 H2O}"#),
        ("吉布斯自由能", #"\Delta G = \Delta H - T\Delta S"#)
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("公式与排版自检")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)

                VStack(alignment: .leading, spacing: 14) {
                    Text("SwiftMath 原生 LaTeX（零 WebView）")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    ClinicalHairline()
                    ForEach(Array(showcaseFormulas.enumerated()), id: \.element.title) { idx, item in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(item.title)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                            ScrollView(.horizontal, showsIndicators: false) {
                                MathFormulaView(item.latex, fontSize: 18, mode: .display, color: ClinicalTheme.inkPrimaryColor)
                                    .padding(.vertical, 4)
                            }
                            Text(item.latex)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                        }
                        if idx < showcaseFormulas.count - 1 {
                            ClinicalHairline()
                        }
                    }
                }

                if let mathSample, let explanation = mathSample.explanation {
                    ClinicalHairline()
                    VStack(alignment: .leading, spacing: 10) {
                        Text("真实题库米氏方程 · \(mathSample.id)")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        RichContentView(explanation, fontSize: 15)
                    }
                }

                if let tableSample, let answer = tableSample.answer {
                    ClinicalHairline()
                    VStack(alignment: .leading, spacing: 10) {
                        Text("真实题库原生表格 · \(tableSample.id)")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        RichContentView(answer, fontSize: 14)
                    }
                }

                ClinicalHairline()
                VStack(alignment: .leading, spacing: 10) {
                    Text("比较符与上下标保真校验")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    RichContentView(
                        "血清 IgG<2 g/L；分子量<10kD；当 pH<pI 时蛋白质带正电；H<sub>2</sub>O 与 Ca<sup>2+</sup>。",
                        fontSize: 15
                    )
                }
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 18)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(ClinicalTheme.canvasColor)
        .task {
            if let ch2 = try? appModel.repository.loadQuestions(courseID: .biochem, chapter: 2) {
                mathSample = ch2.first { $0.id == "ch02-b1-088" }
            }
            if let ch4 = try? appModel.repository.loadQuestions(courseID: .biochem, chapter: 4) {
                tableSample = ch4.first { $0.id == "ch04-short-005" }
            }
        }
    }
}
