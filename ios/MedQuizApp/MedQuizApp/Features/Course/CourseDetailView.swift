import MedQuizCore
import SwiftUI

struct QuizLaunchRequest: Identifiable, Hashable {
    let id = UUID()
    let title: String
    let questionIDs: [String]
    let initialQuestionID: String?
}

struct CourseDetailView: View {
    @Environment(AppModel.self) private var appModel
    let course: CourseIndexEntry

    @State private var manifest: CourseManifest?
    @State private var allQuestions: [Question] = []
    @State private var records: [String: StudyRecord] = [:]
    @State private var examHistory: [ExamHistoryEntry] = []
    @State private var lastSession: CourseLastSession?
    @State private var loadError: String?

    @State private var expandedParts: Set<Int> = []
    @State private var searchQuery = ""
    @State private var searchHits: [QuestionSearchHit] = []
    @State private var activeLaunch: QuizLaunchRequest?
    @State private var showExamSetup = false

    private var courseStyle: AppTheme.CourseVisualStyle {
        AppTheme.style(for: course.id)
    }

    private var stats: CourseProgressStats {
        QuestionFilterEngine.computeStats(questions: allQuestions, records: records)
    }

    private var questionsByChapter: [Int: [Question]] {
        Dictionary(grouping: allQuestions, by: \.chapter)
    }

    private var groupedChapters: [(part: Int, title: String, chapters: [ChapterInfo])] {
        guard let manifest else { return [] }
        var buckets: [Int: (title: String, chapters: [ChapterInfo])] = [:]
        for ch in manifest.chapters {
            let p = ch.part ?? 1
            let t = ch.partTitle ?? "全部章节"
            if buckets[p] == nil {
                buckets[p] = (title: t, chapters: [])
            }
            buckets[p]?.chapters.append(ch)
        }
        return buckets.keys.sorted().map { p in
            (part: p, title: buckets[p]!.title, chapters: buckets[p]!.chapters)
        }
    }

    var body: some View {
        List {
            if let loadError {
                Section {
                    Label(loadError, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.red)
                }
            } else if !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                searchResultsSection
            } else if manifest != nil {
                summarySection
                quickEntriesSection
                chaptersSection
            } else {
                Section {
                    ProgressView("正在加载学科题库…")
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 24)
                }
            }
        }
        .listStyle(.plain)
        .background(Color(.systemBackground))
        .navigationTitle(course.name)
        .navigationBarTitleDisplayMode(.large)
        .searchable(text: $searchQuery, prompt: course.bilingual ? "中英文搜索本题库" : "搜索本题库")
        .onChange(of: searchQuery) { _, newValue in
            runSearch(newValue)
        }
        .navigationDestination(item: $activeLaunch) { launch in
            let questionMap = Dictionary(uniqueKeysWithValues: allQuestions.map { ($0.id, $0) })
            let list = launch.questionIDs.compactMap { questionMap[$0] }
            QuizSessionView(
                course: course,
                title: launch.title,
                questions: list,
                initialQuestionID: launch.initialQuestionID,
                initialRecords: records,
                onRecordsChanged: {
                    Task {
                        await reloadUserRecords()
                        await appModel.refreshSummaries()
                    }
                }
            )
        }
        .navigationDestination(isPresented: $showExamSetup) {
            if let manifest {
                ExamSetupView(
                    course: course,
                    manifest: manifest,
                    allQuestions: allQuestions,
                    records: records,
                    examHistory: examHistory,
                    onStateChanged: {
                        Task {
                            await reloadUserRecords()
                            await appModel.refreshSummaries()
                        }
                    }
                )
            }
        }
        .task {
            await loadCourse()
        }
        .onAppear {
            appModel.pushFocusedCourse(course.id)
            if !allQuestions.isEmpty {
                Task { await reloadUserRecords() }
            }
        }
        .onDisappear {
            appModel.popFocusedCourse(course.id)
        }
    }

    private var summarySection: some View {
        Section {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(stats.done.formatted()) / \(stats.total.formatted())")
                            .font(.title2.weight(.bold).monospacedDigit())
                        Text("已刷题量 · 掌握 \(stats.mastered.formatted())")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if stats.due > 0 {
                        VStack(alignment: .trailing, spacing: 2) {
                            Text("\(stats.due.formatted())")
                                .font(.title3.weight(.bold).monospacedDigit())
                                .foregroundStyle(AppTheme.fuzzyColor)
                            Text("今日待复习")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                ProgressView(value: min(stats.completionFraction, 1.0))
                    .tint(courseStyle.tint)

                HStack(spacing: 12) {
                    miniStat("错题", value: stats.wrong, color: AppTheme.wrongColor)
                    miniStat("模糊", value: stats.fuzzy, color: AppTheme.fuzzyColor)
                    miniStat("收藏", value: stats.bookmarked, color: .orange)
                }
            }
            .padding(.vertical, 4)
        }
    }

    private var quickEntriesSection: some View {
        Section {
            Button {
                guard !allQuestions.isEmpty else { return }
                let targetID = allQuestions.contains(where: { $0.id == lastSession?.questionId })
                    ? lastSession?.questionId
                    : allQuestions.first?.id
                activeLaunch = QuizLaunchRequest(
                    title: "\(course.shortName) · 自选练习",
                    questionIDs: allQuestions.map(\.id),
                    initialQuestionID: targetID
                )
            } label: {
                HStack(spacing: 12) {
                    Capsule(style: .continuous)
                        .fill(courseStyle.tint)
                        .frame(width: 4, height: 22)
                    Text("自选练习")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                    Spacer()
                    Text("\(allQuestions.count.formatted()) 题")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
                .padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Button {
                showExamSetup = true
            } label: {
                HStack(spacing: 12) {
                    Capsule(style: .continuous)
                        .fill(AppTheme.brandTint)
                        .frame(width: 4, height: 22)
                    Text("模拟自测")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                    Spacer()
                    if !examHistory.isEmpty {
                        Text("已考 \(examHistory.count) 次")
                            .font(.subheadline.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
                .padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    private func miniStat(_ label: String, value: Int, color: Color) -> some View {
        HStack(spacing: 4) {
            Circle()
                .fill(color)
                .frame(width: 7, height: 7)
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text("\(value.formatted())")
                .font(.caption.weight(.semibold).monospacedDigit())
        }
    }

    private var chaptersSection: some View {
        Section("按章节练习") {
            ForEach(groupedChapters, id: \.part) { group in
                DisclosureGroup(
                    isExpanded: Binding(
                        get: { expandedParts.contains(group.part) },
                        set: { expanded in
                            if expanded { expandedParts.insert(group.part) }
                            else { expandedParts.remove(group.part) }
                        }
                    )
                ) {
                    ForEach(group.chapters) { chapter in
                        let chapterQs = questionsByChapter[chapter.chapter] ?? []
                        let chStats = QuestionFilterEngine.computeStats(questions: chapterQs, records: records)
                        Button {
                            guard !chapterQs.isEmpty else { return }
                            let targetID = (lastSession?.chapter == chapter.chapter) ? lastSession?.questionId : chapterQs.first?.id
                            activeLaunch = QuizLaunchRequest(
                                title: chapter.title,
                                questionIDs: chapterQs.map(\.id),
                                initialQuestionID: targetID
                            )
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(chapter.title)
                                        .font(.body)
                                        .foregroundStyle(.primary)
                                        .lineLimit(2)
                                    if chStats.done > 0 {
                                        ProgressView(value: min(chStats.completionFraction, 1.0))
                                            .tint(courseStyle.tint)
                                    }
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text("\(chStats.done)/\(chapterQs.count)")
                                        .font(.subheadline.monospacedDigit())
                                        .foregroundStyle(chStats.done > 0 ? .primary : .secondary)
                                    if chStats.wrong > 0 {
                                        Text("错 \(chStats.wrong)")
                                            .font(.caption2.monospacedDigit())
                                            .foregroundStyle(AppTheme.wrongColor)
                                    }
                                }
                                Image(systemName: "chevron.right")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                } label: {
                    Text(group.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                }
            }
        }
    }

    private var searchResultsSection: some View {
        Section("搜索结果（\(searchHits.count)）") {
            if searchHits.isEmpty {
                ContentUnavailableView.search(text: searchQuery)
            } else {
                ForEach(searchHits) { hit in
                    Button {
                        let chQs = questionsByChapter[hit.chapter] ?? []
                        let list = chQs.isEmpty ? allQuestions : chQs
                        activeLaunch = QuizLaunchRequest(
                            title: "第 \(hit.chapter) 章",
                            questionIDs: list.map(\.id),
                            initialQuestionID: hit.questionId
                        )
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Text("第 \(hit.chapter) 章")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(courseStyle.tint)
                                Text(hit.subType)
                                    .font(.caption2)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color(.tertiarySystemGroupedBackground), in: Capsule())
                                    .foregroundStyle(.secondary)
                            }
                            Text(hit.stemPreview)
                                .font(.subheadline)
                                .foregroundStyle(.primary)
                                .lineLimit(2)
                        }
                        .padding(.vertical, 2)
                    }
                }
            }
        }
    }

    private func loadCourse() async {
        do {
            let loadedManifest = try appModel.repository.loadCourseManifest(courseID: course.id)
            let loadedQuestions = try appModel.repository.loadAllQuestions(courseID: course.id)
            manifest = loadedManifest
            allQuestions = loadedQuestions
            await reloadUserRecords()

            if expandedParts.isEmpty {
                if let last = lastSession,
                   let ch = loadedManifest.chapters.first(where: { $0.chapter == last.chapter }),
                   let part = ch.part {
                    expandedParts.insert(part)
                } else if let firstPart = loadedManifest.chapters.first?.part {
                    expandedParts.insert(firstPart)
                } else {
                    expandedParts.insert(1)
                }
            }
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func reloadUserRecords() async {
        guard let database = appModel.database else { return }
        if let loaded = try? await database.loadRecords(course: course.id) {
            records = loaded
        }
        if let history = try? await database.loadExamHistory(course: course.id) {
            examHistory = history
        }
        lastSession = try? await database.loadLastSession(course: course.id)
    }

    private func runSearch(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let database = appModel.database else {
            searchHits = []
            return
        }
        let cid = course.id
        Task {
            if let hits = try? await database.searchQuestions(query: trimmed, course: cid, limit: 60) {
                searchHits = hits
            }
        }
    }
}
