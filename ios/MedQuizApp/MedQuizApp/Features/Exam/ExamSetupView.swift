import MedQuizCore
import SwiftUI

private struct ExamLaunchPayload: Identifiable {
    let id = UUID()
    let questions: [Question]
    let scopeLabel: String
    let selectedTypes: [String]
    let blueprint: ExamBlueprint
}

private struct ExamHistoryInspectPayload: Identifiable {
    let id = UUID()
    let entry: ExamHistoryEntry
}

struct ExamSetupView: View {
    @Environment(AppModel.self) private var appModel

    let course: CourseIndexEntry
    let manifest: CourseManifest
    let allQuestions: [Question]
    let records: [String: StudyRecord]
    let examHistory: [ExamHistoryEntry]
    let onStateChanged: () -> Void

    private enum ScopeMode: String, CaseIterable, Identifiable {
        case all = "全书"
        case part = "分篇"
        case chapters = "自选章节"
        case wrong = "错题"
        case weak = "薄弱章节"
        var id: String { rawValue }
    }

    @State private var scopeMode: ScopeMode = .all
    @State private var selectedPart: Int = 1
    @State private var selectedChapters: Set<Int> = []
    @State private var selectedTypes: Set<String> = []
    @State private var questionCount: Int = 20
    @State private var timeLimitMinutes: Int = 0
    @State private var excludeOutOfScope = true
    @State private var initialized = false

    @State private var activeExam: ExamLaunchPayload?
    @State private var inspectingHistory: ExamHistoryInspectPayload?
    @State private var localHistory: [ExamHistoryEntry] = []

    private let chipColumns = [GridItem(.adaptive(minimum: 84), spacing: 8)]
    private let countPresets = [20, 50, 100, 0]
    private let timePresets = [0, 30, 60, 90, 120]

    private var courseTint: Color {
        AppTheme.style(for: course.id).tint
    }

    private var groupedParts: [(part: Int, title: String, chapters: [ChapterInfo])] {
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

    private var availableTypeKeys: [(key: String, label: String, isSubjective: Bool)] {
        let ordered = ["A1", "A2", "B1", "X", "判断题", "填空题", "判断改错", "名词解释", "简答题", "论述题", "案例分析题"]
        var byKey: [String: Bool] = [:]
        for q in allQuestions {
            let k = (q.subType?.isEmpty == false) ? q.subType! : q.type
            if q.type != "mcq" {
                byKey[k] = true
            } else if byKey[k] == nil {
                byKey[k] = false
            }
        }
        var items: [(String, String, Bool)] = []
        for k in ordered where byKey[k] != nil {
            let label = k == "X" ? "X 多选" : k
            items.append((k, label, byKey[k] ?? false))
        }
        for (k, subj) in byKey where !ordered.contains(k) {
            items.append((k, k, subj))
        }
        return items
    }

    private var weakChapters: [ChapterWeaknessItem] {
        AnalyticsEngine.computeWeakChapters(
            courseID: course.id,
            chapters: manifest.chapters,
            questions: allQuestions,
            records: records,
            limit: 5
        )
    }

    private var currentScope: ExamScope {
        switch scopeMode {
        case .all:
            return .all
        case .part:
            let title = groupedParts.first(where: { $0.part == selectedPart })?.title ?? "第 \(selectedPart) 篇"
            return .part(selectedPart, title)
        case .chapters:
            return .chapters(selectedChapters)
        case .wrong:
            return .wrongOnly
        case .weak:
            return .weakChapters
        }
    }

    private var blueprint: ExamBlueprint {
        ExamBlueprint(
            scope: currentScope,
            selectedTypes: selectedTypes,
            questionCount: questionCount,
            timeLimitMinutes: timeLimitMinutes,
            answerMode: appModel.preferences.examAnswerMode,
            autoNextOnCorrect: appModel.preferences.examAutoNextOnCorrect,
            excludeOutOfScope: excludeOutOfScope
        )
    }

    private var pool: [Question] {
        ExamEngine.buildPool(
            questions: allQuestions,
            chapters: manifest.chapters,
            records: records,
            blueprint: blueprint,
            weakChapterNumbers: Set(weakChapters.map(\.chapter))
        )
    }

    private var targetCount: Int {
        questionCount == 0 ? pool.count : min(questionCount, pool.count)
    }

    private var displayedHistory: [ExamHistoryEntry] {
        localHistory.isEmpty ? examHistory : localHistory
    }

    var body: some View {
        Form {
            Section("抽题范围") {
                Picker("范围", selection: $scopeMode) {
                    ForEach(ScopeMode.allCases) { mode in
                        if mode == .part && groupedParts.count <= 1 {
                            EmptyView()
                        } else {
                            Text(mode.rawValue).tag(mode)
                        }
                    }
                }
                .pickerStyle(.segmented)

                if scopeMode == .part && groupedParts.count > 1 {
                    Picker("选择分篇", selection: $selectedPart) {
                        ForEach(groupedParts, id: \.part) { group in
                            Text(group.title).tag(group.part)
                        }
                    }
                } else if scopeMode == .chapters {
                    DisclosureGroup("已选 \(selectedChapters.count) / \(manifest.chapters.count) 章") {
                        HStack {
                            Button("全选") {
                                selectedChapters = Set(manifest.chapters.map(\.chapter))
                            }
                            .buttonStyle(.borderless)
                            Spacer()
                            Button("清空") {
                                selectedChapters.removeAll()
                            }
                            .buttonStyle(.borderless)
                            .foregroundStyle(.secondary)
                        }

                        ForEach(manifest.chapters) { ch in
                            let picked = selectedChapters.contains(ch.chapter)
                            Button {
                                if picked { selectedChapters.remove(ch.chapter) }
                                else { selectedChapters.insert(ch.chapter) }
                            } label: {
                                HStack {
                                    Text(ch.title)
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer()
                                    if picked {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(courseTint)
                                            .fontWeight(.semibold)
                                    }
                                }
                            }
                        }
                    }
                } else if scopeMode == .weak && weakChapters.isEmpty {
                    Text("当前暂无错题或模糊记录，刷题后会自动识别薄弱章节。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }

                Toggle("自动排除超纲与标记题目", isOn: $excludeOutOfScope)
                    .tint(courseTint)
            }

            Section("题型（可多选，留空为全部）") {
                LazyVGrid(columns: chipColumns, alignment: .leading, spacing: 8) {
                    ForEach(availableTypeKeys, id: \.key) { item in
                        let active = selectedTypes.contains(item.key)
                        Button {
                            if active { selectedTypes.remove(item.key) }
                            else { selectedTypes.insert(item.key) }
                        } label: {
                            Text(item.isSubjective ? "\(item.label)·自评" : item.label)
                                .font(.caption.weight(active ? .semibold : .regular))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .frame(maxWidth: .infinity, minHeight: 34)
                                .padding(.horizontal, 6)
                                .background(
                                    active ? courseTint.opacity(0.16) : Color(.tertiarySystemGroupedBackground),
                                    in: Capsule()
                                )
                                .foregroundStyle(active ? courseTint : .primary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 4)
            }

            Section("题量与计时") {
                Picker("预设题量", selection: $questionCount) {
                    ForEach(countPresets, id: \.self) { value in
                        Text(value == 0 ? "全部" : "\(value)题").tag(value)
                    }
                }
                .pickerStyle(.segmented)

                if pool.count > 0 {
                    Stepper(
                        value: Binding(
                            get: { targetCount },
                            set: { questionCount = $0 }
                        ),
                        in: 1...max(1, pool.count)
                    ) {
                        LabeledContent("本次抽题", value: "\(targetCount) / \(pool.count) 题")
                    }
                }

                Picker("限时", selection: $timeLimitMinutes) {
                    ForEach(timePresets, id: \.self) { mins in
                        Text(mins == 0 ? "不限时" : "\(mins) 分钟").tag(mins)
                    }
                }
            }

            Section("答案核对方式") {
                Picker(
                    "核对方式",
                    selection: Binding(
                        get: { appModel.preferences.examAnswerMode },
                        set: { mode in appModel.updatePreferences { $0.examAnswerMode = mode } }
                    )
                ) {
                    ForEach(ExamAnswerMode.allCases) { mode in
                        Text(mode.shortLabel).tag(mode)
                    }
                }
                .pickerStyle(.segmented)

                if appModel.preferences.examAnswerMode == .perQuestion {
                    Toggle(
                        "答对后自动跳到下一题",
                        isOn: Binding(
                            get: { appModel.preferences.examAutoNextOnCorrect },
                            set: { val in appModel.updatePreferences { $0.examAutoNextOnCorrect = val } }
                        )
                    )
                    .tint(courseTint)
                }

                Text(appModel.preferences.examAnswerMode == .perQuestion
                     ? "单选作答即显示正误与解析；多选与主观题点「核对本题」即时核对，交卷后统一计分复盘。"
                     : "作答期间隐藏答案与解析，交卷后统一评分并逐题复盘。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            Section {
                let objCount = pool.filter { $0.type == "mcq" }.count
                let subjCount = pool.count - objCount
                LabeledContent("题池可用") {
                    Text("\(pool.count) 题（客观 \(objCount) / 主观 \(subjCount)）")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                }

                Button {
                    startExam()
                } label: {
                    Text(pool.isEmpty ? "当前条件暂无题目" : "开始模拟自测（\(targetCount) 题）")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(courseTint)
                .disabled(pool.isEmpty)
                .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
            }

            if !displayedHistory.isEmpty {
                Section("最近模拟记录") {
                    ForEach(Array(displayedHistory.prefix(10).enumerated()), id: \.offset) { _, entry in
                        Button {
                            inspectingHistory = ExamHistoryInspectPayload(entry: entry)
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(entry.fields["scopeLabel"]?.stringValue ?? "模拟试卷")
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    let dateStr = Date(timeIntervalSince1970: entry.date / 1000.0)
                                        .formatted(date: .abbreviated, time: .shortened)
                                    let elapsed = entry.fields["elapsedSec"]?.intValue ?? 0
                                    Text("\(dateStr) · 用时 \(ExamEngine.formatDuration(elapsed))")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if let score = entry.fields["score"]?.intValue {
                                    Text("\(score) 分")
                                        .font(.headline.monospacedDigit())
                                        .foregroundStyle(score >= 60 ? courseTint : AppTheme.wrongColor)
                                } else {
                                    Text("待自评")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(AppTheme.fuzzyColor)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
            }
        }
        .navigationTitle("\(course.shortName) · 模拟自测")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            appModel.pushFocusedCourse(course.id)
            if !initialized {
                initialized = true
                selectedTypes = ExamEngine.defaultObjectiveTypes(in: allQuestions)
                selectedPart = groupedParts.first?.part ?? 1
                localHistory = examHistory
            }
            Task { await refreshHistory() }
        }
        .onDisappear {
            appModel.popFocusedCourse(course.id)
        }
        .fullScreenCover(item: $activeExam) { payload in
            ExamSessionView(
                course: course,
                chapters: manifest.chapters,
                questions: payload.questions,
                scopeLabel: payload.scopeLabel,
                selectedTypes: payload.selectedTypes,
                blueprint: payload.blueprint,
                initialRecords: records,
                onFinished: {
                    Task {
                        await refreshHistory()
                        onStateChanged()
                    }
                }
            )
        }
        .sheet(item: $inspectingHistory) { item in
            let entry = item.entry
            let breakdowns = ExamEngine.buildChapterBreakdowns(from: entry, chapters: manifest.chapters)
            let report = ExamReport(
                entry: entry,
                score: entry.fields["score"]?.intValue,
                total: entry.fields["total"]?.intValue ?? 0,
                correct: entry.fields["correct"]?.intValue ?? 0,
                wrong: entry.fields["wrong"]?.intValue ?? 0,
                fuzzy: entry.fields["fuzzy"]?.intValue ?? 0,
                blank: entry.fields["blank"]?.intValue ?? 0,
                pendingSelfGrade: entry.pendingSelfGrade > 0 ? Int(entry.pendingSelfGrade) : 0,
                objectiveTotal: entry.fields["objectiveTotal"]?.intValue ?? 0,
                objectiveCorrect: entry.fields["objectiveCorrect"]?.intValue ?? 0,
                subjectiveTotal: entry.fields["subjectiveTotal"]?.intValue ?? 0,
                subjectiveGraded: entry.fields["subjectiveGraded"]?.intValue ?? 0,
                elapsedSec: entry.fields["elapsedSec"]?.intValue ?? 0,
                missedIDs: entry.fields["missedIds"]?.arrayValue?.compactMap(\.stringValue) ?? [],
                chapterBreakdowns: breakdowns
            )
            NavigationStack {
                ExamResultView(
                    course: course,
                    report: report,
                    scopeLabel: entry.fields["scopeLabel"]?.stringValue ?? "模拟试卷",
                    onReviewAll: nil,
                    onReviewMissed: nil,
                    onRetakeMissed: makeMissedRetakeAction(missedIDs: report.missedIDs, dismissHistory: true)
                )
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("关闭") { inspectingHistory = nil }
                    }
                }
            }
        }
    }

    private func makeMissedRetakeAction(missedIDs: [String], dismissHistory: Bool) -> (() -> Void)? {
        let qMap = Dictionary(uniqueKeysWithValues: allQuestions.map { ($0.id, $0) })
        let picked = missedIDs.compactMap { qMap[$0] }
        guard !picked.isEmpty else { return nil }
        return {
            if dismissHistory { inspectingHistory = nil }
            let types = Array(Set(picked.compactMap(\.subType)))
            activeExam = ExamLaunchPayload(
                questions: picked,
                scopeLabel: "错题重测",
                selectedTypes: types,
                blueprint: blueprint
            )
        }
    }

    private func startExam() {
        let currentPool = pool
        guard !currentPool.isEmpty else { return }
        let picked = ExamEngine.sampleAtomicQuestions(pool: currentPool, targetSize: targetCount)
        guard !picked.isEmpty else { return }
        let types = selectedTypes.isEmpty
            ? Array(Set(picked.compactMap(\.subType)))
            : Array(selectedTypes)
        activeExam = ExamLaunchPayload(
            questions: picked,
            scopeLabel: currentScope.displayLabel,
            selectedTypes: types,
            blueprint: blueprint
        )
    }

    private func refreshHistory() async {
        guard let database = appModel.database else { return }
        if let loaded = try? await database.loadExamHistory(course: course.id) {
            localHistory = loaded
        }
    }
}
