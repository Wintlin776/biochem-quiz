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

    private var tint: Color { AppTheme.style(for: course.id).tint }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                scoreHero

                Divider()

                statsGrid

                if !report.chapterBreakdowns.isEmpty {
                    Divider()
                    chapterChartSection
                }

                Divider()

                actionButtons
            }
            .padding(20)
        }
        .background(Color(.systemBackground))
        .navigationTitle("成绩单")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var scoreHero: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(scopeLabel)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                if let score = report.score {
                    Text("\(score)")
                        .font(.system(size: 52, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(score >= 60 ? tint : AppTheme.wrongColor)
                    Text("分")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.secondary)
                } else {
                    Text("待自评")
                        .font(.largeTitle.weight(.bold))
                        .foregroundStyle(AppTheme.fuzzyColor)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4) {
                    Text("用时 \(ExamEngine.formatDuration(report.elapsedSec))")
                        .font(.subheadline.weight(.medium).monospacedDigit())
                    Text("共 \(report.total) 题")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            if report.pendingSelfGrade > 0 {
                Text("含 \(report.pendingSelfGrade) 道主观题待自评，复盘自评后自动更新得分。")
                    .font(.caption)
                    .foregroundStyle(AppTheme.fuzzyColor)
            }
        }
    }

    private var statsGrid: some View {
        HStack(spacing: 0) {
            statCell("正确", value: report.correct, color: AppTheme.correctColor)
            Divider().frame(height: 36)
            statCell("错误", value: report.wrong, color: AppTheme.wrongColor)
            Divider().frame(height: 36)
            statCell("模糊", value: report.fuzzy, color: AppTheme.fuzzyColor)
            Divider().frame(height: 36)
            statCell("未答", value: report.blank, color: .secondary)
        }
    }

    private func statCell(_ title: String, value: Int, color: Color) -> some View {
        VStack(spacing: 4) {
            Text("\(value)")
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(value > 0 ? color : .secondary)
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private var chapterChartSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("各章节正确率")
                .font(.subheadline.weight(.semibold))

            Chart(report.chapterBreakdowns) { item in
                BarMark(
                    x: .value("正确率", Int((item.accuracy * 100).rounded())),
                    y: .value("章节", "第\(item.chapter)章")
                )
                .foregroundStyle(item.accuracy >= 0.6 ? tint : AppTheme.wrongColor)
                .cornerRadius(4)
                .annotation(position: .trailing) {
                    Text("\(Int((item.accuracy * 100).rounded()))%")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            .chartXScale(domain: 0...100)
            .frame(height: CGFloat(max(120, report.chapterBreakdowns.count * 34)))
        }
    }

    private var actionButtons: some View {
        VStack(spacing: 12) {
            if let onReviewAll {
                Button(action: onReviewAll) {
                    Text("逐题复盘（\(report.total) 题）")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(tint)
            }
            if let onReviewMissed {
                Button(action: onReviewMissed) {
                    Text("复盘错题与未答（\(report.missedIDs.count) 题）")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
            }
            if let onRetakeMissed {
                Button(action: onRetakeMissed) {
                    Text("错题重测（\(report.missedIDs.count) 题）")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .tint(AppTheme.wrongColor)
            }
        }
    }
}
