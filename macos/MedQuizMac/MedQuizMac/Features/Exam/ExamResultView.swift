import Charts
import MedQuizCore
import SwiftUI

struct ExamResultView: View {
    let course: CourseIndexEntry
    let report: ExamReport
    let scopeLabel: String
    let onReviewAll: (() -> Void)?
    let onReviewMissed: (() -> Void)?
    let onRetakeMissed: (() -> Void)?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                scoreHero

                ClinicalHairline()

                statsGrid

                if !report.chapterBreakdowns.isEmpty {
                    ClinicalHairline()
                    chapterChartSection
                }

                if onReviewAll != nil || onReviewMissed != nil || onRetakeMissed != nil {
                    ClinicalHairline()
                    actionButtons
                }
            }
            .padding(16)
        }
        .background(ClinicalTheme.railColor)
    }

    private var scoreHero: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(scopeLabel)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let score = report.score {
                    Text("\(score)")
                        .font(.system(size: 42, weight: .bold).monospacedDigit())
                        .foregroundStyle(score >= 60 ? ClinicalTheme.accentColor : ClinicalTheme.wrongColor)
                    Text("分")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                } else {
                    Text("待自评")
                        .font(.system(size: 28, weight: .bold))
                        .foregroundStyle(ClinicalTheme.fuzzyColor)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text("用时 \(ExamEngine.formatDuration(report.elapsedSec))")
                        .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    Text("共 \(report.total) 题")
                        .font(.system(size: 11.5).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                }
            }
            if report.pendingSelfGrade > 0 {
                Text("含 \(report.pendingSelfGrade) 道主观题待自评，复盘自评后自动更新得分。")
                    .font(.system(size: 12))
                    .foregroundStyle(ClinicalTheme.fuzzyColor)
            }
        }
    }

    private var statsGrid: some View {
        HStack(spacing: 0) {
            statCell("正确", value: report.correct, color: ClinicalTheme.correctColor)
            ClinicalHairline(axis: .vertical).frame(height: 32)
            statCell("错误", value: report.wrong, color: ClinicalTheme.wrongColor)
            ClinicalHairline(axis: .vertical).frame(height: 32)
            statCell("模糊", value: report.fuzzy, color: ClinicalTheme.fuzzyColor)
            ClinicalHairline(axis: .vertical).frame(height: 32)
            statCell("未答", value: report.blank, color: ClinicalTheme.inkSecondaryColor)
        }
        .padding(.vertical, 10)
        .background(ClinicalTheme.paperColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.cardRadius, style: .continuous))
    }

    private func statCell(_ title: String, value: Int, color: Color) -> some View {
        VStack(spacing: 2) {
            Text("\(value)")
                .font(.system(size: 18, weight: .bold).monospacedDigit())
                .foregroundStyle(value > 0 ? color : ClinicalTheme.inkTertiaryColor)
            Text(title)
                .font(.system(size: 11))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
        }
        .frame(maxWidth: .infinity)
    }

    private var chapterChartSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("各章节正确率")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)

            Chart(report.chapterBreakdowns) { item in
                BarMark(
                    x: .value("正确率", Int((item.accuracy * 100).rounded())),
                    y: .value("章节", "第\(item.chapter)章")
                )
                .foregroundStyle(item.accuracy >= 0.6 ? ClinicalTheme.accentColor : ClinicalTheme.wrongColor)
                .cornerRadius(3)
                .annotation(position: .trailing) {
                    Text("\(Int((item.accuracy * 100).rounded()))%")
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                }
            }
            .chartXScale(domain: 0...100)
            .frame(height: CGFloat(max(110, report.chapterBreakdowns.count * 32)))
        }
    }

    private var actionButtons: some View {
        VStack(spacing: 8) {
            if let onReviewAll {
                Button(action: onReviewAll) {
                    Text("逐题复盘（\(report.total) 题）")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(ClinicalButtonStyle(variant: .primary))
            }
            if let onReviewMissed {
                Button(action: onReviewMissed) {
                    Text("复盘错题与未答（\(report.missedIDs.count) 题）")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(ClinicalButtonStyle(variant: .secondary))
            }
            if let onRetakeMissed {
                Button(action: onRetakeMissed) {
                    Text("错题重测（\(report.missedIDs.count) 题）")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(ClinicalButtonStyle(variant: .destructive))
            }
        }
    }
}
