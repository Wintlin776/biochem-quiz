import Charts
import MedQuizCore
import SwiftUI

struct AnalyticsView: View {
    @Environment(AppModel.self) private var appModel

    @State private var dailyPoints: [DailyActivityPoint] = []
    @State private var forecastPoints: [SRSForecastPoint] = []
    @State private var examTrends: [ExamScorePoint] = []
    @State private var weakChapters: [ChapterWeaknessItem] = []
    @State private var allRecordsByCourse: [CourseID: [String: StudyRecord]] = [:]
    @State private var totalDone = 0
    @State private var totalMastered = 0
    @State private var totalExams = 0

    private var overallAccuracy: Int {
        totalDone > 0 ? Int((Double(totalMastered) / Double(totalDone) * 100).rounded()) : 0
    }

    var body: some View {
        GeometryReader { geo in
            let twoCols = geo.size.width >= 780
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    HStack(alignment: .center) {
                        Text("学习统计")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        Spacer()
                        Button {
                            Task { await loadAnalytics() }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 12, weight: .medium))
                                .frame(width: 28, height: 28)
                        }
                        .buttonStyle(AnalyticsIconButtonStyle())
                        .help("刷新统计")
                        .accessibilityLabel("刷新统计")
                    }

                    // Unified left-aligned typographic KPI strip matching Home Overview
                    VStack(spacing: 0) {
                        HStack(spacing: 0) {
                            metricCell("累计已练", value: totalDone.formatted(), color: ClinicalTheme.inkPrimaryColor)
                            ClinicalHairline(axis: .vertical).frame(height: 36)
                            metricCell("已掌握", value: totalMastered.formatted(), color: ClinicalTheme.correctColor)
                            ClinicalHairline(axis: .vertical).frame(height: 36)
                            metricCell("整体掌握率", value: "\(overallAccuracy)%", color: ClinicalTheme.accentColor)
                            ClinicalHairline(axis: .vertical).frame(height: 36)
                            metricCell("模拟次数", value: "\(totalExams)", color: ClinicalTheme.inkSecondaryColor)
                        }
                        .padding(.bottom, 14)
                        ClinicalHairline()
                    }

                    // Open-canvas charts (zero card boxes, zero dashed vertical gridlines)
                    if twoCols {
                        HStack(alignment: .top, spacing: 28) {
                            dailyChartSection
                                .frame(maxWidth: .infinity)
                            ClinicalHairline(axis: .vertical)
                                .frame(height: 196)
                            forecastChartSection
                                .frame(maxWidth: .infinity)
                        }
                    } else {
                        dailyChartSection
                        ClinicalHairline()
                        forecastChartSection
                    }

                    if !examTrends.isEmpty {
                        ClinicalHairline()
                        VStack(alignment: .leading, spacing: 12) {
                            sectionTitle("模拟成绩趋势")
                            Chart(examTrends) { pt in
                                LineMark(x: .value("日期", pt.date), y: .value("分数", pt.score))
                                    .foregroundStyle(ClinicalTheme.accentColor)
                                    .interpolationMethod(.catmullRom)
                                PointMark(x: .value("日期", pt.date), y: .value("分数", pt.score))
                                    .foregroundStyle(AppTheme.style(for: pt.courseID).tint)
                            }
                            .chartXAxis {
                                AxisMarks { _ in
                                    AxisValueLabel(format: .dateTime.month(.defaultDigits).day(.defaultDigits))
                                }
                            }
                            .chartYScale(domain: 0...100)
                            .frame(height: 165)
                        }
                    }

                    ClinicalHairline()

                    // Open Weak Chapters Top 5 directly on canvas
                    VStack(alignment: .leading, spacing: 4) {
                        sectionTitle("薄弱章节")
                            .padding(.bottom, 6)

                        if weakChapters.isEmpty {
                            Text("暂无薄弱章节")
                                .font(.system(size: 13))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                                .padding(.vertical, 12)
                        } else {
                            ForEach(Array(weakChapters.enumerated()), id: \.element.id) { idx, item in
                                WeakChapterRow(item: item) {
                                    launchWeakChapter(item)
                                }
                                if idx < weakChapters.count - 1 {
                                    ClinicalHairline(color: ClinicalTheme.hairlineColor.opacity(0.65))
                                        .padding(.leading, 30)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 32)
                .padding(.top, 8)
                .padding(.bottom, 24)
            }
            .background(ClinicalTheme.canvasColor)
        }
        .task {
            await loadAnalytics()
        }
    }

    private var dailyChartSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("近 14 天")
            if dailyPoints.allSatisfy({ $0.count == 0 }) {
                Text("暂无作答记录")
                    .font(.system(size: 12.5))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    .frame(maxWidth: .infinity, minHeight: 168, alignment: .center)
            } else {
                Chart(dailyPoints) { pt in
                    BarMark(x: .value("日期", pt.date, unit: .day), y: .value("题数", pt.count))
                        .foregroundStyle(ClinicalTheme.accentColor)
                        .cornerRadius(2)
                        .annotation(position: .top) {
                            if pt.count > 0 {
                                Text("\(pt.count)")
                                    .font(.system(size: 10.5).monospacedDigit())
                                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                            }
                        }
                }
                .chartXAxis {
                    AxisMarks(values: .stride(by: .day, count: 4)) { _ in
                        AxisValueLabel(format: .dateTime.month(.defaultDigits).day(.defaultDigits))
                    }
                }
                .chartYAxis {
                    AxisMarks(position: .trailing) { _ in
                        AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5))
                            .foregroundStyle(ClinicalTheme.hairlineColor)
                        AxisValueLabel()
                    }
                }
                .frame(height: 168)
            }
        }
    }

    private var forecastChartSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("未来 7 天复习")
            Chart(forecastPoints) { pt in
                BarMark(x: .value("时间", pt.label), y: .value("待复习", pt.count))
                    .foregroundStyle(pt.dayOffset == 0 ? ClinicalTheme.fuzzyColor : ClinicalTheme.accentColor.opacity(0.75))
                    .cornerRadius(3)
                    .annotation(position: .top) {
                        if pt.count > 0 {
                            Text("\(pt.count)")
                                .font(.system(size: 10.5).monospacedDigit())
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                    }
            }
            .chartXAxis {
                AxisMarks { _ in
                    AxisValueLabel()
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing) { _ in
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5))
                        .foregroundStyle(ClinicalTheme.hairlineColor)
                    AxisValueLabel()
                }
            }
            .frame(height: 168)
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
    }

    private func metricCell(_ title: String, value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            Text(value)
                .font(.system(size: 22, weight: .semibold).monospacedDigit())
                .foregroundStyle(color)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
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

        var doneSum = 0
        var masteredSum = 0
        var weakAll: [ChapterWeaknessItem] = []

        for c in courses {
            let recs = byCourse[c.id] ?? [:]
            let qs = (try? appModel.repository.loadAllQuestions(courseID: c.id)) ?? []
            let st = QuestionFilterEngine.computeStats(questions: qs, records: recs)
            doneSum += st.done
            masteredSum += st.mastered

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

        totalDone = doneSum
        totalMastered = masteredSum
        weakChapters = weakAll
            .sorted { lhs, rhs in
                if lhs.errorRate != rhs.errorRate { return lhs.errorRate > rhs.errorRate }
                return (lhs.wrong + lhs.fuzzy) > (rhs.wrong + rhs.fuzzy)
            }
            .prefix(5)
            .map { $0 }
    }

    private func launchWeakChapter(_ item: ChapterWeaknessItem) {
        guard let course = appModel.courseEntry(for: item.courseID) else { return }
        let qs = (try? appModel.repository.loadAllQuestions(courseID: item.courseID))?.filter { $0.chapter == item.chapter } ?? []
        guard !qs.isEmpty else { return }
        let recs = allRecordsByCourse[item.courseID] ?? [:]
        appModel.onOpenQuiz?(
            GlobalResumeLaunchPayload(
                course: course,
                title: "\(course.shortName) · \(item.title)",
                questions: qs,
                initialQuestionID: qs.first?.id,
                records: recs
            ),
            false
        )
    }
}

private struct WeakChapterRow: View {
    let item: ChapterWeaknessItem
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        let courseTint = AppTheme.style(for: item.courseID).tint
        let accPct = min(100, max(0, Int((item.accuracy * 100).rounded())))

        Button(action: action) {
            HStack(spacing: 12) {
                Circle().fill(courseTint).frame(width: 8, height: 8)
                Text(item.title)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    .lineLimit(1)
                Spacer()
                ClinicalMasteryStripView(
                    mastered: accPct,
                    fuzzy: 0,
                    wrong: max(0, 100 - accPct),
                    total: 100
                )
                .frame(width: 112)
                .help("正确率 \(accPct)% · 错 \(item.wrong) · 模糊 \(item.fuzzy)")

                Text("\(accPct)%")
                    .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    .frame(width: 40, alignment: .trailing)

                Image(systemName: "chevron.right")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    .opacity(isHovering ? 1.0 : 0.0)
                    .frame(width: 14)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 10)
            .background(isHovering ? ClinicalTheme.hoverColor : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
        .help("针对练习 · 错 \(item.wrong) · 模糊 \(item.fuzzy)")
    }
}

private struct AnalyticsIconButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        BodyView(configuration: configuration)
    }

    private struct BodyView: View {
        let configuration: Configuration
        @State private var isHovering = false

        var body: some View {
            configuration.label
                .foregroundStyle(isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor)
                .background(isHovering ? ClinicalTheme.hoverColor : .clear, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                .opacity(configuration.isPressed ? 0.78 : 1.0)
                .onHover { isHovering = $0 }
        }
    }
}
