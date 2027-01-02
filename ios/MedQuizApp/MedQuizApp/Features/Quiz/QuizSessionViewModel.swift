import Foundation
import MedQuizCore
import Observation

enum QuizHapticEvent: Equatable {
    case correct(Int)
    case wrong(Int)
    case selection(Int)
}

@Observable
@MainActor
final class QuizSessionViewModel {
    let course: CourseIndexEntry
    let title: String
    let sourceQuestions: [Question]
    let repository: ContentRepository
    let database: StudyDatabase?
    let defaultTypeFilter: String
    let onRecordsChanged: () -> Void
    let onPreferencesChanged: (StudyPreferences) -> Void
    let onSessionUpdated: (CourseLastSession) -> Void
    let onFilterMemoryChanged: (CourseFilterMemory) -> Void

    var questions: [Question]
    var records: [String: StudyRecord]
    var preferences: StudyPreferences
    var activeQuestionID: String?
    var languageMode: QuestionLanguageMode
    var sessionState: QuizSessionState
    var hapticEvent: QuizHapticEvent?

    // Live in-session filter & ordering state (hosted in the bottom popup sheet)
    var statusFilter: QuestionStatusFilter = .all
    var typeFilter: String = "all"
    var hideOutOfScope: Bool
    var shuffleOrder: Bool = false

    private var shuffledOrderIDs: [String] = []
    private var hapticCounter = 0
    private var autoNextTask: Task<Void, Never>?
    private var isProgrammaticJump = false

    var hasActiveFilter: Bool {
        statusFilter != .all || typeFilter != defaultTypeFilter || shuffleOrder
    }

    var filterSummaryText: String {
        var parts: [String] = []
        if statusFilter != .all {
            parts.append(statusFilter.displayName)
        }
        if typeFilter != "all" {
            let label = availableTypeFilters.first(where: { $0.key == typeFilter })?.label ?? typeFilter
            parts.append(label)
        }
        if shuffleOrder {
            parts.append("随机")
        }
        return parts.joined(separator: " · ")
    }

    var availableTypeFilters: [(key: String, label: String)] {
        var items: [(String, String)] = [("all", "全部题型")]
        let hasMcq = sourceQuestions.contains { $0.type == "mcq" }
        if hasMcq { items.append(("mcq", "选择题")) }
        let orderedSubTypes = ["A1", "A2", "B1", "X", "判断题", "填空题", "判断改错", "名词解释", "简答题", "论述题", "案例分析题"]
        let presentSubTypes = Set(sourceQuestions.compactMap(\.subType))
        for st in orderedSubTypes where presentSubTypes.contains(st) {
            let label = st == "X" ? "X 多选" : st
            items.append((st, label))
        }
        return items
    }

    var currentIndex: Int {
        guard let activeQuestionID,
              let idx = questions.firstIndex(where: { $0.id == activeQuestionID }) else {
            return 0
        }
        return idx
    }

    var currentQuestion: Question? {
        guard !questions.isEmpty else { return nil }
        return questions[currentIndex]
    }

    var canGoPrevious: Bool { currentIndex > 0 }
    var canGoNext: Bool { currentIndex < questions.count - 1 }

    var sessionMode: QuizSessionMode { sessionState.mode }

    init(
        course: CourseIndexEntry,
        title: String,
        questions: [Question],
        initialQuestionID: String?,
        initialRecords: [String: StudyRecord],
        repository: ContentRepository,
        database: StudyDatabase?,
        preferences: StudyPreferences,
        initialFilterMemory: CourseFilterMemory? = nil,
        initialMode: QuizSessionMode = .practice,
        onRecordsChanged: @escaping () -> Void,
        onPreferencesChanged: @escaping (StudyPreferences) -> Void = { _ in },
        onSessionUpdated: @escaping (CourseLastSession) -> Void = { _ in },
        onFilterMemoryChanged: @escaping (CourseFilterMemory) -> Void = { _ in }
    ) {
        self.course = course
        self.title = title
        self.sourceQuestions = questions
        self.questions = questions
        self.records = initialRecords
        self.repository = repository
        self.database = database
        self.preferences = preferences
        self.hideOutOfScope = preferences.hideOutOfScope
        self.defaultTypeFilter = (initialFilterMemory != nil && questions.contains(where: { $0.type == "mcq" })) ? "mcq" : "all"
        self.sessionState = QuizSessionState(mode: initialMode)
        self.onRecordsChanged = onRecordsChanged
        self.onPreferencesChanged = onPreferencesChanged
        self.onSessionUpdated = onSessionUpdated
        self.onFilterMemoryChanged = onFilterMemoryChanged
        self.languageMode = course.bilingual ? preferences.languageMode : .zh

        if let mem = initialFilterMemory {
            let resolvedType: String
            if mem.typeFilter != "all",
               !questions.contains(where: { QuestionFilterEngine.matchesType(question: $0, typeFilter: mem.typeFilter) }) {
                resolvedType = "all"
            } else {
                resolvedType = mem.typeFilter
            }
            self.statusFilter = mem.statusFilter
            self.typeFilter = resolvedType
            self.shuffleOrder = mem.shuffleOrder
            if mem.shuffleOrder {
                self.shuffledOrderIDs = questions.map(\.id).shuffled()
            }
            var filtered = QuestionFilterEngine.filter(
                questions: questions,
                records: initialRecords,
                criteria: QuestionFilterCriteria(
                    chapter: nil,
                    typeFilter: resolvedType == "all" ? nil : resolvedType,
                    statusFilter: mem.statusFilter,
                    hideOutOfScope: preferences.hideOutOfScope
                )
            )
            if self.shuffleOrder, !self.shuffledOrderIDs.isEmpty {
                let rank = Dictionary(uniqueKeysWithValues: self.shuffledOrderIDs.enumerated().map { ($1, $0) })
                filtered.sort { (rank[$0.id] ?? Int.max) < (rank[$1.id] ?? Int.max) }
            }
            self.questions = filtered
        }

        if let initialQuestionID, self.questions.contains(where: { $0.id == initialQuestionID }) {
            self.activeQuestionID = initialQuestionID
        } else {
            self.activeQuestionID = self.questions.first?.id
        }
    }

    // MARK: - In-Session Filtering & Live Preferences

    func countForStatus(_ filter: QuestionStatusFilter) -> Int {
        QuestionFilterEngine.filter(
            questions: sourceQuestions,
            records: records,
            criteria: QuestionFilterCriteria(
                chapter: nil,
                typeFilter: typeFilter == "all" ? nil : typeFilter,
                statusFilter: filter,
                hideOutOfScope: hideOutOfScope
            )
        ).count
    }

    func applyFilters(
        status: QuestionStatusFilter? = nil,
        type: String? = nil,
        hideOutOfScope: Bool? = nil,
        shuffle: Bool? = nil
    ) {
        cancelAutoNext()
        if let status { self.statusFilter = status }
        if let type { self.typeFilter = type }
        if let hideOutOfScope {
            self.hideOutOfScope = hideOutOfScope
            if self.preferences.hideOutOfScope != hideOutOfScope {
                var next = self.preferences
                next.hideOutOfScope = hideOutOfScope
                self.preferences = next
                onPreferencesChanged(next)
            }
        }
        if let shuffle {
            if shuffle && !self.shuffleOrder {
                self.shuffledOrderIDs = sourceQuestions.map(\.id).shuffled()
            } else if !shuffle {
                self.shuffledOrderIDs = []
            }
            self.shuffleOrder = shuffle
        }

        var filtered = QuestionFilterEngine.filter(
            questions: sourceQuestions,
            records: records,
            criteria: QuestionFilterCriteria(
                chapter: nil,
                typeFilter: typeFilter == "all" ? nil : typeFilter,
                statusFilter: statusFilter,
                hideOutOfScope: self.hideOutOfScope
            )
        )

        if shuffleOrder, !shuffledOrderIDs.isEmpty {
            let rank = Dictionary(uniqueKeysWithValues: shuffledOrderIDs.enumerated().map { ($1, $0) })
            filtered.sort { (rank[$0.id] ?? Int.max) < (rank[$1.id] ?? Int.max) }
        }

        let prevID = activeQuestionID
        questions = filtered
        if let prevID, filtered.contains(where: { $0.id == prevID }) {
            activeQuestionID = prevID
        } else {
            activeQuestionID = filtered.first?.id
        }

        onFilterMemoryChanged(CourseFilterMemory(
            statusFilter: statusFilter,
            typeFilter: typeFilter,
            shuffleOrder: shuffleOrder
        ))
    }

    func resetFilters() {
        applyFilters(status: .all, type: defaultTypeFilter, shuffle: false)
    }

    func updatePreferences(_ mutate: (inout StudyPreferences) -> Void) {
        var next = preferences
        mutate(&next)
        let hideChanged = next.hideOutOfScope != preferences.hideOutOfScope
        let langChanged = next.languageMode != preferences.languageMode
        preferences = next
        if !next.autoNext {
            cancelAutoNext()
        }
        if langChanged && course.bilingual {
            languageMode = next.languageMode
        }
        onPreferencesChanged(next)
        if hideChanged {
            applyFilters(hideOutOfScope: next.hideOutOfScope)
        }
    }

    // MARK: - Records & Grading

    func setSessionMode(_ mode: QuizSessionMode) {
        guard sessionState.mode != mode else { return }
        cancelAutoNext()
        sessionState.mode = mode
        emitHaptic(.selection(nextCounter()))
    }

    func multiSelections(for qid: String) -> Set<String> {
        sessionState.multiSelections[qid] ?? []
    }

    func record(for qid: String) -> StudyRecord {
        records[qid] ?? StudyRecord()
    }

    func isAnswered(_ question: Question) -> Bool {
        sessionState.isAnsweredInSession(question)
    }

    func isRevealed(_ question: Question) -> Bool {
        sessionState.isRevealed(question)
    }

    func canInteractWithOptions(_ question: Question) -> Bool {
        sessionState.canInteractWithOptions(question)
    }

    func displayedChoiceString(for question: Question) -> String {
        sessionState.displayedChoiceString(for: question)
    }

    func activeSubjectiveGradeStatus(for question: Question) -> String? {
        sessionState.activeSubjectiveGradeStatus(for: question, record: record(for: question.id))
    }

    func canRedoInSession(_ question: Question) -> Bool {
        sessionState.canRedoInSession(question)
    }

    func aiTutorRecord(for question: Question) -> StudyRecord {
        var copy = record(for: question.id)
        if sessionMode == .practice, let choice = sessionState.submittedChoices[question.id] {
            copy.userChoice = .string(choice)
        } else {
            copy.userChoice = nil
        }
        return copy
    }

    func selectSingleChoice(_ key: String, for question: Question) {
        guard canInteractWithOptions(question) else { return }
        cancelAutoNext()
        let isCorrect = QuizEngine.gradeSingleChoice(question: question, selectedKey: key)
        var rec = record(for: question.id)
        QuizEngine.applyObjectiveAnswer(
            record: &rec,
            choice: key,
            isCorrect: isCorrect,
            preset: preferences.srsPreset,
            examDate: preferences.examDate
        )
        sessionState.recordObjectiveSubmission(choice: key, for: question.id)
        commit(rec, for: question.id)
        emitHaptic(isCorrect ? .correct(nextCounter()) : .wrong(nextCounter()))
        if sessionMode == .practice && isCorrect && preferences.autoNext && canGoNext {
            scheduleAutoNext(fromQuestionID: question.id)
        }
    }

    func toggleMultiChoice(_ key: String, for question: Question) {
        guard sessionState.toggleMultiSelection(key, for: question) else { return }
        emitHaptic(.selection(nextCounter()))
    }

    func submitMultiChoice(for question: Question) {
        guard canInteractWithOptions(question) else { return }
        cancelAutoNext()
        let chosen = sessionState.multiSelections[question.id] ?? []
        guard !chosen.isEmpty else { return }
        let normalized = QuizEngine.normalizeMultiAnswer(chosen.joined())
        let isCorrect = QuizEngine.gradeMultiChoice(question: question, selectedKeys: chosen)
        var rec = record(for: question.id)
        QuizEngine.applyObjectiveAnswer(
            record: &rec,
            choice: normalized,
            isCorrect: isCorrect,
            preset: preferences.srsPreset,
            examDate: preferences.examDate
        )
        sessionState.recordObjectiveSubmission(choice: normalized, for: question.id)
        commit(rec, for: question.id)
        emitHaptic(isCorrect ? .correct(nextCounter()) : .wrong(nextCounter()))
        if sessionMode == .practice && isCorrect && preferences.autoNext && canGoNext {
            scheduleAutoNext(fromQuestionID: question.id)
        }
    }

    func revealSubjective(for question: Question) {
        sessionState.revealSubjective(for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func gradeSubjective(_ outcome: SRSOutcome, for question: Question) {
        cancelAutoNext()
        var rec = record(for: question.id)
        QuizEngine.applySubjectiveOutcome(
            record: &rec,
            outcome: outcome,
            preset: preferences.srsPreset,
            examDate: preferences.examDate
        )
        sessionState.recordSubjectiveOutcome(outcome, for: question.id)
        commit(rec, for: question.id)
        emitHaptic(outcome == .mastered ? .correct(nextCounter()) : .wrong(nextCounter()))
        if sessionMode == .practice && outcome == .mastered && preferences.autoNext && canGoNext {
            scheduleAutoNext(fromQuestionID: question.id)
        }
    }

    func markFuzzy(for question: Question) {
        cancelAutoNext()
        var rec = record(for: question.id)
        QuizEngine.applySubjectiveOutcome(
            record: &rec,
            outcome: .fuzzy,
            preset: preferences.srsPreset,
            examDate: preferences.examDate
        )
        commit(rec, for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func toggleBookmark(for question: Question) {
        var rec = record(for: question.id)
        QuizEngine.toggleBookmark(record: &rec)
        commit(rec, for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func toggleOutOfScope(for question: Question) {
        var rec = record(for: question.id)
        QuizEngine.toggleOutOfScope(record: &rec)
        commit(rec, for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func clearSessionAnswer(for question: Question) {
        cancelAutoNext()
        sessionState.clearSessionState(for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func resetAnswer(for question: Question) {
        cancelAutoNext()
        var rec = record(for: question.id)
        QuizEngine.resetQuestion(record: &rec)
        sessionState.clearSessionState(for: question.id)
        commit(rec, for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func saveNote(_ text: String, for question: Question) {
        var rec = record(for: question.id)
        QuizEngine.setNote(record: &rec, note: text)
        commit(rec, for: question.id)
    }

    func setTag(_ tag: String, active: Bool, for question: Question) {
        var rec = record(for: question.id)
        QuizEngine.setTag(record: &rec, tag: tag, active: active)
        commit(rec, for: question.id)
        emitHaptic(.selection(nextCounter()))
    }

    func goPrevious() {
        guard canGoPrevious else { return }
        jumpTo(questionID: questions[currentIndex - 1].id)
    }

    func goNext() {
        guard canGoNext else { return }
        jumpTo(questionID: questions[currentIndex + 1].id)
    }

    func jumpTo(questionID: String) {
        cancelAutoNext()
        guard questions.contains(where: { $0.id == questionID }) else { return }
        isProgrammaticJump = true
        activeQuestionID = questionID
        Task { @MainActor in
            self.isProgrammaticJump = false
        }
        persistLastSession()
    }

    func handleActiveQuestionChanged() {
        if !isProgrammaticJump {
            cancelAutoNext()
        }
        persistLastSession()
    }

    func persistLastSession() {
        guard let q = currentQuestion else { return }
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        let session = CourseLastSession(chapter: q.chapter, questionId: q.id, updatedAt: nowMs)
        onSessionUpdated(session)
        guard let database else { return }
        let cid = course.id
        Task {
            try? await database.saveLastSession(course: cid, session: session)
        }
    }

    func cancelAutoNext() {
        autoNextTask?.cancel()
        autoNextTask = nil
    }

    func resolveAssetURL(_ relPath: String) -> URL? {
        repository.resolveFileURL(relativePath: relPath)
    }

    private func scheduleAutoNext(fromQuestionID: String) {
        let delayMs = max(250, min(preferences.autoNextDelayMs, 2000))
        autoNextTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(delayMs))
            guard !Task.isCancelled else { return }
            guard self.activeQuestionID == fromQuestionID, self.canGoNext else { return }
            self.goNext()
        }
    }

    private func commit(_ record: StudyRecord, for qid: String) {
        records[qid] = record
        let cid = course.id
        guard let database else {
            onRecordsChanged()
            return
        }
        let callback = onRecordsChanged
        Task {
            try? await database.saveRecord(course: cid, qid: qid, record: record, markDirty: true)
            await MainActor.run {
                callback()
            }
        }
    }

    private func emitHaptic(_ event: QuizHapticEvent) {
        hapticEvent = event
    }

    private func nextCounter() -> Int {
        hapticCounter += 1
        return hapticCounter
    }
}
