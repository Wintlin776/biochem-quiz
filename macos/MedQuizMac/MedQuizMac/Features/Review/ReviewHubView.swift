import MedQuizCore
import SwiftUI

struct ReviewHubView: View {
    @Environment(AppModel.self) private var appModel
    @State private var selectedFilter: QuestionStatusFilter = .due
    @State private var isPreparing = false

    private let tabs: [(title: String, filter: QuestionStatusFilter, color: Color)] = [
        ("待复习", .due, ClinicalTheme.fuzzyColor),
        ("错题", .wrong, ClinicalTheme.wrongColor),
        ("模糊", .fuzzy, Color(nsColor: .dynamic(light: 0xB5622B, dark: 0xE09662))),
        ("收藏", .bookmarked, ClinicalTheme.bookmarkColor)
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .center) {
                    Text("复习中心")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    Spacer()
                    Button {
                        Task { await appModel.refreshSummaries() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 12, weight: .medium))
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(ReviewIconButtonStyle())
                    .help("刷新队列")
                    .accessibilityLabel("刷新队列")
                }

                // Inline borderless tab bar with monospaced counts
                VStack(spacing: 0) {
                    HStack(spacing: 4) {
                        ForEach(tabs, id: \.filter) { tab in
                            ReviewFilterTab(
                                title: tab.title,
                                count: totalCount(for: tab.filter),
                                color: tab.color,
                                selected: selectedFilter == tab.filter
                            ) {
                                selectedFilter = tab.filter
                                appModel.preferredReviewFilter = tab.filter
                            }
                        }
                        Spacer()
                    }
                    .padding(.bottom, 10)
                    ClinicalHairline()
                }

                // Open flat course queue directly on canvas
                if let courses = appModel.contentIndex?.courses {
                    let matching = courses.filter { count(for: $0.id, filter: selectedFilter) > 0 }
                    if matching.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "checkmark.circle")
                                .font(.system(size: 26, weight: .light))
                                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                            Text("暂无\(selectedFilter.displayName)题目")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 56)
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(matching.enumerated()), id: \.element.id) { idx, course in
                                let cnt = count(for: course.id, filter: selectedFilter)
                                let tint = AppTheme.style(for: course.id).tint
                                ReviewCourseRow(course: course, count: cnt, tint: tint, disabled: isPreparing) {
                                    openQueue(course: course, filter: selectedFilter)
                                }
                                if idx < matching.count - 1 {
                                    ClinicalHairline(color: ClinicalTheme.hairlineColor.opacity(0.65))
                                        .padding(.leading, 32)
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 32)
            .padding(.top, 8)
            .padding(.bottom, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(ClinicalTheme.canvasColor)
        .task {
            selectedFilter = appModel.preferredReviewFilter
            await appModel.refreshSummaries()
        }
    }

    private func totalCount(for filter: QuestionStatusFilter) -> Int {
        switch filter {
        case .due: appModel.totalDue
        case .wrong: appModel.totalWrong
        case .fuzzy: appModel.totalFuzzy
        case .bookmarked: appModel.totalBookmarked
        default: 0
        }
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
            appModel.onOpenQuiz?(
                GlobalResumeLaunchPayload(
                    course: course,
                    title: "\(course.shortName) · \(filter.displayName)",
                    questions: filtered,
                    initialQuestionID: filtered.first?.id,
                    records: records
                ),
                false
            )
        }
    }
}

private struct ReviewIconButtonStyle: ButtonStyle {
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

private struct ReviewFilterTab: View {
    let title: String
    let count: Int
    let color: Color
    let selected: Bool
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title)
                    .font(.system(size: 13, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? ClinicalTheme.inkPrimaryColor : (isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor))
                Text(count.formatted())
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(count > 0 ? color : ClinicalTheme.inkTertiaryColor)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(
                selected ? ClinicalTheme.activePillColor : (isHovering ? ClinicalTheme.hoverColor : .clear),
                in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
            )
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
        .animation(.easeOut(duration: 0.10), value: isHovering)
    }
}

private struct ReviewCourseRow: View {
    let course: CourseIndexEntry
    let count: Int
    let tint: Color
    let disabled: Bool
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Circle()
                    .fill(tint)
                    .frame(width: 8, height: 8)
                Text(course.name)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    .lineLimit(1)
                Spacer()
                Text("\(count.formatted()) 题")
                    .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkTertiaryColor)
                    .padding(.leading, 4)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .background(isHovering ? ClinicalTheme.hoverColor : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .onHover { isHovering = $0 }
        .help("开始复习 \(count) 题")
    }
}
