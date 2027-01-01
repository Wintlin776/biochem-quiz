import Charts
import MedQuizCore
import SwiftUI

struct AnalyticsView: View {
    @Environment(AppModel.self) private var appModel

    let onPracticeWeakChapter: (CourseIndexEntry, [Question], [String: StudyRecord], String) -> Void

    @State private var dailyPoints: [DailyActivityPoint] = []
    @State private var forecastPoints: [SRSForecastPoint] = []
    @State private var courseBars: [CourseMasteryBar] = []
    @State private var examTrends: [ExamScorePoint] = []
    @State private var weakChapters: [ChapterWeaknessItem] = []
    @State private var allRecordsByCourse: [CourseID: [String: StudyRecord]] = [:]
    @State private var totalExams = 0
    @State private var loaded = false

    private var totalDone: Int { courseBars.reduce(0) { $0 + $1.done } }
    private var totalMastered: Int { courseBars.reduce(0) { $0 + $1.mastered } }
    private var overallAccuracy: Int {
        totalDone > 0 ? Int((Double(totalMastered) / Double(totalDone) * 100).rounded()) : 0
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                overviewRow

                Divider()

                VStack(alignment: .leading, spacing: 10) {
                    Text("近 14 天刷题节奏")
                        .font(.subheadline.weight(.semibold))
                    if dailyPoints.allSatisfy({ $0.count == 0 }) {
                        Text("开始刷题后，这里将记录每日作答曲线。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 20)
                    } else {
                        Chart(dailyPoints) { pt in
                            BarMark(
                                x: .value("日期", pt.date, unit: .day),
                                y: .value("题数", pt.count)
                            )
                            .foregroundStyle(AppTheme.brandTint)
                            .cornerRadius(3)
                        }
                        .chartXAxis {
                            AxisMarks(values: .stride(by: .day, count: 4)) { _ in
                                AxisGridLine()
                                AxisValueLabel(format: .dateTime.month(.defaultDigits).day(.defaultDigits))
                            }
                        }
                        .frame(height: 150)
                    }
                }

                Divider()

                VStack(alignment: .leading, spacing: 10) {
                    Text("未来 7 天复习负荷（SRS）")
                        .font(.subheadline.weight(.semibold))
                    Chart(forecastPoints) { pt in
                        BarMark(
                            x: .value("时间", pt.label),
                            y: .value("待复习", pt.count)
                        )
                        .foregroundStyle(pt.dayOffset == 0 ? AppTheme.fuzzyColor : Color.teal)
                        .cornerRadius(4)
                        .annotation(position: .top) {
                            if pt.count > 0 {
                                Text("\(pt.count)")
                                    .font(.caption2.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .frame(height: 140)
                }

                Divider()

                VStack(alignment: .leading, spacing: 10) {
                    Text("五科掌握进度")
                        .font(.subheadline.weight(.semibold))
                    Chart(courseBars) { bar in
                        BarMark(
                            x: .value("完成率", Int((bar.completionRate * 100).rounded())),
                            y: .value("学科", bar.shortName)
                        )
                        .foregroundStyle(AppTheme.style(for: bar.courseID).tint)
                        .cornerRadius(4)
                        .annotation(position: .trailing) {
                            Text("\(bar.done)/\(bar.total)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    .chartXScale(domain: 0...100)
                    .frame(height: CGFloat(max(140, courseBars.count * 34)))
                }

                if !examTrends.isEmpty {
                    Divider()
                    VStack(alignment: .leading, spacing: 10) {
                        Text("模拟自测成绩趋势")
                            .font(.subheadline.weight(.semibold))
                        Chart(examTrends) { pt in
                            LineMark(
                                x: .value("日期", pt.date),
                                y: .value("分数", pt.score)
                            )
                            .foregroundStyle(AppTheme.brandTint)
                            .interpolationMethod(.catmullRom)
                            PointMark(
                                x: .value("日期", pt.date),
                                y: .value("分数", pt.score)
                            )
                            .foregroundStyle(AppTheme.style(for: pt.courseID).tint)
                        }
                        .chartYScale(domain: 0...100)
                        .frame(height: 150)
                    }
                }

                Divider()

                VStack(alignment: .leading, spacing: 10) {
                    Text("薄弱章节 Top 5")
                        .font(.subheadline.weight(.semibold))
                    if weakChapters.isEmpty {
                        Text("暂无薄弱章节记录，继续刷题后自动生成针对性练习。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(weakChapters) { item in
                            let courseTint = AppTheme.style(for: item.courseID).tint
                            HStack(spacing: 12) {
                                Capsule(style: .continuous)
                                    .fill(courseTint)
                                    .frame(width: 4, height: 30)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title)
                                        .font(.subheadline.weight(.medium))
                                        .lineLimit(1)
                                    Text("错 \(item.wrong) · 模糊 \(item.fuzzy) · 正确率 \(Int((item.accuracy * 100).rounded()))%")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("练习") {
                                    launchWeakChapter(item)
                                }
                                .buttonStyle(.bordered)
                                .buttonBorderShape(.capsule)
                                .controlSize(.small)
                                .tint(courseTint)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .padding(20)
        }
        .background(Color(.systemBackground))
        .task {
            await loadAnalytics()
        }
        .refreshable {
            await loadAnalytics()
        }
    }

    private var overviewRow: some View {
        HStack(spacing: 0) {
            metricCell("已刷", value: totalDone.formatted(), color: .primary)
            Divider().frame(height: 34)
            metricCell("掌握", value: totalMastered.formatted(), color: AppTheme.correctColor)
            Divider().frame(height: 34)
            metricCell("正确率", value: "\(overallAccuracy)%", color: AppTheme.brandTint)
            Divider().frame(height: 34)
            metricCell("模拟", value: "\(totalExams)", color: .teal)
        }
    }

    private func metricCell(_ title: String, value: String, color: Color) -> some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func loadAnalytics() async {
        guard let database = appModel.database,
              let courses = appModel.contentIndex?.courses else { return }
        let byCourse = (try? await database.loadAllRecordsByCourse()) ?? [:]
        let exams = (try? await database.loadAllExamHistory()) ?? [:]
        self.allRecordsByCourse = byCourse

        let allRecs = byCourse.values.flatMap { Array($0.values) }
        dailyPoints = AnalyticsEngine.computeDailyActivity(allRecords: allRecs, days: 14)
        forecastPoints = AnalyticsEngine.computeSRSForecast(allRecords: allRecs, days: 7)
        examTrends = AnalyticsEngine.extractExamTrends(entriesByCourse: exams, limit: 15)
        totalExams = exams.values.reduce(0) { $0 + $1.count }

        var bars: [CourseMasteryBar] = []
        var weakAll: [ChapterWeaknessItem] = []

        for c in courses {
            let recs = byCourse[c.id] ?? [:]
            let qs = (try? appModel.repository.loadAllQuestions(courseID: c.id)) ?? []
            let st = QuestionFilterEngine.computeStats(questions: qs, records: recs)
            bars.append(CourseMasteryBar(
                courseID: c.id,
                shortName: c.shortName,
                total: c.totalQuestions,
                done: st.done,
                mastered: st.mastered,
                wrong: st.wrong,
                completionRate: c.totalQuestions > 0 ? Double(st.done) / Double(c.totalQuestions) : 0,
                accuracyRate: st.done > 0 ? Double(st.mastered) / Double(st.done) : 0
            ))

            if let manifest = try? appModel.repository.loadCourseManifest(courseID: c.id) {
                let w = AnalyticsEngine.computeWeakChapters(
                    courseID: c.id,
                    chapters: manifest.chapters,
                    questions: qs,
                    records: recs,
                    limit: 5
                )
                weakAll.append(contentsOf: w)
            }
        }

        courseBars = bars
        weakChapters = weakAll
            .sorted { lhs, rhs in
                if lhs.errorRate != rhs.errorRate { return lhs.errorRate > rhs.errorRate }
                return (lhs.wrong + lhs.fuzzy) > (rhs.wrong + rhs.fuzzy)
            }
            .prefix(5)
            .map { $0 }
        loaded = true
    }

    private func launchWeakChapter(_ item: ChapterWeaknessItem) {
        guard let course = appModel.courseEntry(for: item.courseID) else { return }
        let qs = (try? appModel.repository.loadAllQuestions(courseID: item.courseID))?.filter { $0.chapter == item.chapter } ?? []
        guard !qs.isEmpty else { return }
        let recs = allRecordsByCourse[item.courseID] ?? [:]
        onPracticeWeakChapter(course, qs, recs, "\(course.shortName) · \(item.title)")
    }
}
