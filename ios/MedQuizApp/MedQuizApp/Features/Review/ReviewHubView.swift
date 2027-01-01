import MedQuizCore
import SwiftUI

private struct ReviewLaunchPayload: Identifiable {
    let id = UUID()
    let course: CourseIndexEntry
    let title: String
    let questions: [Question]
    let initialQuestionID: String?
    let records: [String: StudyRecord]
}

struct ReviewHubView: View {
    private enum HubMode: String, CaseIterable, Identifiable {
        case queues = "复习队列"
        case analytics = "学习统计"
        case forum = "纠错讨论"
        var id: String { rawValue }
    }

    @Environment(AppModel.self) private var appModel
    @State private var hubMode: HubMode = .queues
    @State private var selectedFilter: QuestionStatusFilter = .due
    @State private var launchPayload: ReviewLaunchPayload?
    @State private var isPreparing = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("视图", selection: $hubMode) {
                    ForEach(HubMode.allCases) { mode in
                        Text(mode.rawValue).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 8)

                switch hubMode {
                case .queues:
                    queueListView
                case .analytics:
                    AnalyticsView { course, questions, records, title in
                        launchPayload = ReviewLaunchPayload(
                            course: course,
                            title: title,
                            questions: questions,
                            initialQuestionID: questions.first?.id,
                            records: records
                        )
                    }
                case .forum:
                    CorrectionForumView { course, questions, records, title, targetID in
                        launchPayload = ReviewLaunchPayload(
                            course: course,
                            title: title,
                            questions: questions,
                            initialQuestionID: targetID,
                            records: records
                        )
                    }
                }
            }
            .background(Color(.systemBackground))
            .navigationTitle("复习")
            .sheet(item: $launchPayload) { payload in
                NavigationStack {
                    QuizSessionView(
                        course: payload.course,
                        title: payload.title,
                        questions: payload.questions,
                        initialQuestionID: payload.initialQuestionID,
                        initialRecords: payload.records,
                        applyCourseFilterMemory: false,
                        onRecordsChanged: {
                            Task { await appModel.refreshSummaries() }
                        }
                    )
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("关闭") { launchPayload = nil }
                        }
                    }
                }
            }
        }
    }

    private var queueListView: some View {
        List {
            Section {
                HStack(spacing: 0) {
                    reviewMetric(title: "待复习", count: appModel.totalDue, color: AppTheme.fuzzyColor, filter: .due)
                    Divider().frame(height: 36)
                    reviewMetric(title: "错题", count: appModel.totalWrong, color: AppTheme.wrongColor, filter: .wrong)
                    Divider().frame(height: 36)
                    reviewMetric(title: "模糊", count: appModel.totalFuzzy, color: .orange, filter: .fuzzy)
                    Divider().frame(height: 36)
                    reviewMetric(title: "收藏", count: appModel.totalBookmarked, color: .indigo, filter: .bookmarked)
                }
                .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
            }

            if let courses = appModel.contentIndex?.courses {
                let matching = courses.filter { count(for: $0.id, filter: selectedFilter) > 0 }
                Section("\(selectedFilter.displayName) · 分科队列") {
                    if matching.isEmpty {
                        ContentUnavailableView(
                            "暂无\(selectedFilter.displayName)题目",
                            systemImage: "checkmark.circle",
                            description: Text("继续刷题后，需巩固或收藏的题目会自动汇集到这里。")
                        )
                        .listRowBackground(Color.clear)
                    } else {
                        ForEach(matching) { course in
                            let cnt = count(for: course.id, filter: selectedFilter)
                            let tint = AppTheme.style(for: course.id).tint
                            Button {
                                openQueue(course: course, filter: selectedFilter)
                            } label: {
                                HStack(spacing: 12) {
                                    Capsule(style: .continuous)
                                        .fill(tint)
                                        .frame(width: 4, height: 28)
                                    Text(course.name)
                                        .font(.body)
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer()
                                    Text("\(cnt.formatted()) 题")
                                        .font(.subheadline.weight(.semibold).monospacedDigit())
                                        .foregroundStyle(tint)
                                    Image(systemName: "chevron.right")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(.vertical, 4)
                            }
                            .disabled(isPreparing)
                        }
                    }
                }
            }
        }
        .listStyle(.plain)
        .background(Color(.systemBackground))
        .refreshable {
            await appModel.refreshSummaries()
        }
        .task {
            await appModel.refreshSummaries()
        }
    }

    private func reviewMetric(title: String, count: Int, color: Color, filter: QuestionStatusFilter) -> some View {
        let selected = selectedFilter == filter
        return Button {
            selectedFilter = filter
        } label: {
            VStack(alignment: .center, spacing: 4) {
                Text(count.formatted())
                    .font(.title3.weight(.bold).monospacedDigit())
                    .foregroundStyle(count > 0 ? color : .secondary)
                Text(title)
                    .font(.caption.weight(selected ? .semibold : .regular))
                    .foregroundStyle(selected ? color : .secondary)
                Capsule()
                    .fill(selected ? color : Color.clear)
                    .frame(width: 24, height: 3)
            }
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func count(for courseID: CourseID, filter: QuestionStatusFilter) -> Int {
        let s = appModel.courseSummaries[courseID] ?? CourseSavedSummary()
        return switch filter {
        case .due: s.due
        case .wrong: s.wrong
        case .fuzzy: s.fuzzy
        case .bookmarked: s.bookmarked
        default: 0
        }
    }

    private func openQueue(course: CourseIndexEntry, filter: QuestionStatusFilter) {
        guard let database = appModel.database, !isPreparing else { return }
        isPreparing = true
        Task {
            defer { isPreparing = false }
            let records = (try? await database.loadRecords(course: course.id)) ?? [:]
            let allQuestions = (try? appModel.repository.loadAllQuestions(courseID: course.id)) ?? []
            let filtered = QuestionFilterEngine.filter(
                questions: allQuestions,
                records: records,
                criteria: QuestionFilterCriteria(
                    statusFilter: filter,
                    hideOutOfScope: appModel.preferences.hideOutOfScope
                )
            )
            guard !filtered.isEmpty else { return }
            launchPayload = ReviewLaunchPayload(
                course: course,
                title: "\(course.shortName) · \(filter.displayName)",
                questions: filtered,
                initialQuestionID: filtered.first?.id,
                records: records
            )
        }
    }
}
