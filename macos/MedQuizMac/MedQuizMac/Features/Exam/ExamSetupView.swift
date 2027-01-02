import MedQuizCore
import SwiftUI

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
    @State private var localHistory: [ExamHistoryEntry] = []

    private let countPresets = [20, 50, 100, 0]
    private let timePresets = [0, 30, 60, 90, 120]

    private var courseTint: Color { AppTheme.style(for: course.id).tint }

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
        GeometryReader { geo in
            let twoColumns = geo.size.width >= 820
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(spacing: 10) {
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(courseTint)
                            .frame(width: 9, height: 9)
                        Text("\(course.name) · 模拟自测")
                            .font(.system(size: 20, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        Spacer()
                    }

                    if twoColumns {
                        HStack(alignment: .top, spacing: 18) {
                            configColumn
                                .frame(maxWidth: .infinity)
                            historyColumn
                                .frame(width: min(360, geo.size.width * 0.36))
                        }
                    } else {
                        configColumn
                        historyColumn
                    }
                }
                .padding(.horizontal, 32)
                .padding(.vertical, 18)
            }
            .background(ClinicalTheme.canvasColor)
        }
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
    }

    private var configColumn: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) {
                sectionTitle("抽题范围")
                Picker("范围", selection: $scopeMode) {
                    ForEach(ScopeMode.allCases) { mode in
                        if !(mode == .part && groupedParts.count <= 1) {
                            Text(mode.rawValue).tag(mode)
                        }
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                if scopeMode == .part && groupedParts.count > 1 {
                    Picker("分篇", selection: $selectedPart) {
                        ForEach(groupedParts, id: \.part) { group in
                            Text(group.title).tag(group.part)
                        }
                    }
                } else if scopeMode == .chapters {
                    chapterSelector
                } else if scopeMode == .weak && weakChapters.isEmpty {
                    Text("当前暂无错题或模糊记录，刷题后会自动识别薄弱章节。")
                        .font(.system(size: 12))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                }

                Toggle("自动排除超纲与标记题目", isOn: $excludeOutOfScope)
                    .font(.system(size: 13))
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 12) {
                sectionTitle("题型（可多选，留空为全部）")
                ClinicalFlowLayout(spacing: 6) {
                    ForEach(availableTypeKeys, id: \.key) { item in
                        let active = selectedTypes.contains(item.key)
                        ClinicalChip(
                            title: item.isSubjective ? "\(item.label)·自评" : item.label,
                            active: active
                        ) {
                            if active { selectedTypes.remove(item.key) }
                            else { selectedTypes.insert(item.key) }
                        }
                    }
                }
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 14) {
                sectionTitle("题量与计时")
                Picker("预设题量", selection: $questionCount) {
                    ForEach(countPresets, id: \.self) { value in
                        Text(value == 0 ? "全部" : "\(value) 题").tag(value)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                if pool.count > 0 {
                    HStack {
                        Text("本次抽题")
                            .font(.system(size: 13))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        Spacer()
                        Stepper(
                            value: Binding(get: { targetCount }, set: { questionCount = $0 }),
                            in: 1...max(1, pool.count)
                        ) {
                            Text("\(targetCount) / \(pool.count) 题")
                                .font(.system(size: 13, weight: .medium).monospacedDigit())
                        }
                    }
                }

                HStack {
                    Text("考试限时")
                        .font(.system(size: 13))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    Spacer()
                    Picker("限时", selection: $timeLimitMinutes) {
                        ForEach(timePresets, id: \.self) { mins in
                            Text(mins == 0 ? "不限时" : "\(mins) 分钟").tag(mins)
                        }
                    }
                    .labelsHidden()
                    .frame(width: 140)
                }

                ClinicalHairline()

                sectionTitle("答案核对方式")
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
                .labelsHidden()

                if appModel.preferences.examAnswerMode == .perQuestion {
                    Toggle(
                        "答对后自动跳到下一题",
                        isOn: Binding(
                            get: { appModel.preferences.examAutoNextOnCorrect },
                            set: { val in appModel.updatePreferences { $0.examAutoNextOnCorrect = val } }
                        )
                    )
                    .font(.system(size: 13))
                }

                Text(appModel.preferences.examAnswerMode == .perQuestion
                     ? "单选作答即显示正误与解析；多选与主观题点「核对本题」即时核对，交卷后统一计分复盘。"
                     : "作答期间隐藏答案与解析，交卷后统一评分并逐题复盘。")
                    .font(.system(size: 12))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            }

            let objCount = pool.filter { $0.type == "mcq" }.count
            let subjCount = pool.count - objCount
            HStack {
                Text("题池可用：\(pool.count) 题（客观 \(objCount) / 主观 \(subjCount)）")
                    .font(.system(size: 12.5).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                Spacer()
                Button(pool.isEmpty ? "当前条件暂无题目" : "开始模拟自测（\(targetCount) 题）") {
                    startExam()
                }
                .buttonStyle(ClinicalButtonStyle(variant: .primary))
                .disabled(pool.isEmpty)
            }
            .padding(.top, 2)
        }
    }

    private var chapterSelector: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("已选 \(selectedChapters.count) / \(manifest.chapters.count) 章")
                    .font(.system(size: 12.5).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                Spacer()
                Button("全选") { selectedChapters = Set(manifest.chapters.map(\.chapter)) }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                Button("清空") { selectedChapters.removeAll() }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
            }

            ScrollView {
                VStack(spacing: 0) {
                    ForEach(manifest.chapters) { ch in
                        let picked = selectedChapters.contains(ch.chapter)
                        Button {
                            if picked { selectedChapters.remove(ch.chapter) }
                            else { selectedChapters.insert(ch.chapter) }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: picked ? "checkmark.square.fill" : "square")
                                    .foregroundStyle(picked ? ClinicalTheme.accentColor : ClinicalTheme.inkTertiaryColor)
                                Text(ch.title)
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                                    .lineLimit(1)
                                Spacer()
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        ClinicalHairline()
                    }
                }
            }
            .frame(maxHeight: 200)
            .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
        }
    }

    private var historyColumn: some View {
        DesktopSectionCard {
            VStack(alignment: .leading, spacing: 12) {
                sectionTitle("最近模拟记录")
                if displayedHistory.isEmpty {
                    Text("交卷后的模拟成绩、用时和薄弱章节分析将归档于此。")
                        .font(.system(size: 12.5))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        .padding(.vertical, 12)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(displayedHistory.prefix(12).enumerated()), id: \.offset) { idx, entry in
                            Button {
                                inspectHistory(entry)
                            } label: {
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(entry.fields["scopeLabel"]?.stringValue ?? "模拟试卷")
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                                            .lineLimit(1)
                                        let dateStr = Date(timeIntervalSince1970: entry.date / 1000.0)
                                            .formatted(date: .abbreviated, time: .shortened)
                                        let elapsed = entry.fields["elapsedSec"]?.intValue ?? 0
                                        Text("\(dateStr) · \(ExamEngine.formatDuration(elapsed))")
                                            .font(.system(size: 11.5).monospacedDigit())
                                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                                    }
                                    Spacer()
                                    if let score = entry.fields["score"]?.intValue {
                                        Text("\(score) 分")
                                            .font(.system(size: 13.5, weight: .semibold).monospacedDigit())
                                            .foregroundStyle(score >= 60 ? ClinicalTheme.accentColor : ClinicalTheme.wrongColor)
                                    } else {
                                        Text("待自评")
                                            .font(.system(size: 11.5, weight: .semibold))
                                            .foregroundStyle(ClinicalTheme.fuzzyColor)
                                    }
                                }
                                .padding(.vertical, 9)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if idx < min(12, displayedHistory.count) - 1 {
                                ClinicalHairline()
                            }
                        }
                    }
                }
            }
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
    }

    private func inspectHistory(_ entry: ExamHistoryEntry) {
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
        let qMap = Dictionary(uniqueKeysWithValues: allQuestions.map { ($0.id, $0) })
        let missedQs = report.missedIDs.compactMap { qMap[$0] }
        let retakeAction: (() -> Void)? = missedQs.isEmpty ? nil : {
            appModel.onCloseInspector?()
            appModel.onOpenExam?(ExamLaunchConfig(
                course: course,
                chapters: manifest.chapters,
                questions: missedQs,
                scopeLabel: "错题重测",
                selectedTypes: Array(Set(missedQs.compactMap(\.subType))),
                blueprint: blueprint,
                initialRecords: records,
                onFinished: {
                    Task {
                        await refreshHistory()
                        onStateChanged()
                    }
                }
            ))
        }
        appModel.onOpenInspector?(.examReport(
            course: course,
            report: report,
            scopeLabel: entry.fields["scopeLabel"]?.stringValue ?? "模拟试卷",
            onRetakeMissed: retakeAction
        ))
    }

    private func startExam() {
        let currentPool = pool
        guard !currentPool.isEmpty else { return }
        let picked = ExamEngine.sampleAtomicQuestions(pool: currentPool, targetSize: targetCount)
        guard !picked.isEmpty else { return }
        let types = selectedTypes.isEmpty ? Array(Set(picked.compactMap(\.subType))) : Array(selectedTypes)
        appModel.onOpenExam?(ExamLaunchConfig(
            course: course,
            chapters: manifest.chapters,
            questions: picked,
            scopeLabel: currentScope.displayLabel,
            selectedTypes: types,
            blueprint: blueprint,
            initialRecords: records,
            onFinished: {
                Task {
                    await refreshHistory()
                    onStateChanged()
                }
            }
        ))
    }

    private func refreshHistory() async {
        guard let database = appModel.database else { return }
        if let loaded = try? await database.loadExamHistory(course: course.id) {
            localHistory = loaded
        }
    }
}
