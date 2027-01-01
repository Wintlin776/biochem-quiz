import Foundation
import MedQuizCore
import Observation

@Observable
@MainActor
final class ExamSessionViewModel {
    enum ReviewFilter: String, CaseIterable, Identifiable {
        case all = "全部"
        case missed = "错题与未答"
        case pending = "待自评"
        var id: String { rawValue }
    }

    let course: CourseIndexEntry
    let chapters: [ChapterInfo]
    let allExamQuestions: [Question]
    let scopeLabel: String
    let selectedTypes: [String]
    let blueprint: ExamBlueprint
    let existingRecords: [String: StudyRecord]
    let preferences: StudyPreferences
    let repository: ContentRepository
    let database: StudyDatabase?
    let onPersisted: () -> Void

    var displayedQuestions: [Question]
    var activeQuestionID: String?
    var languageMode: QuestionLanguageMode
    var answers: [String: String] = [:]
    var multiSelections: [String: Set<String>] = [:]
    var selfGrades: [String: SRSOutcome] = [:]
    var revealedIDs: Set<String> = []
    var flaggedIDs: Set<String> = []
    var hapticEvent: QuizHapticEvent?

    var elapsedSec: Int = 0
    var isSubmitted = false
    var report: ExamReport?
    var reviewFilter: ReviewFilter = .all
    var showResultSheet = false

    private var timerTask: Task<Void, Never>?
    private var autoNextTask: Task<Void, Never>?
    private var hapticCounter = 0
    private var examDateMs: Double = Date().timeIntervalSince1970 * 1000.0
    private var isProgrammaticJump = false

    var isInstantCheck: Bool {
        !isSubmitted && blueprint.answerMode == .perQuestion
    }

    var remainingSec: Int? {
        guard blueprint.timeLimitMinutes > 0 else { return nil }
        return max(0, blueprint.timeLimitMinutes * 60 - elapsedSec)
    }

    var timerText: String {
        if let rem = remainingSec {
            return ExamEngine.formatDuration(rem)
        }
        return ExamEngine.formatDuration(elapsedSec)
    }

    var isTimerLow: Bool {
        guard let rem = remainingSec else { return false }
        return rem > 0 && rem <= 300
    }

    var answeredCount: Int {
        allExamQuestions.reduce(0) { acc, q in
            if QuizEngine.kind(for: q) == .subjective {
                return acc + (selfGrades[q.id] != nil ? 1 : 0)
            }
            let raw = answers[q.id] ?? ""
            return acc + (raw.isEmpty ? 0 : 1)
        }
    }

    var unansweredCount: Int {
        max(0, allExamQuestions.count - answeredCount)
    }

    var currentIndex: Int {
        guard let activeQuestionID,
              let idx = displayedQuestions.firstIndex(where: { $0.id == activeQuestionID }) else {
            return 0
        }
        return idx
    }

    var currentQuestion: Question? {
        guard !displayedQuestions.isEmpty else { return nil }
        return displayedQuestions[currentIndex]
    }

    var canGoPrevious: Bool { currentIndex > 0 }
    var canGoNext: Bool { currentIndex < displayedQuestions.count - 1 }

    init(
        course: CourseIndexEntry,
        chapters: [ChapterInfo],
        questions: [Question],
        scopeLabel: String,
        selectedTypes: [String],
        blueprint: ExamBlueprint,
        existingRecords: [String: StudyRecord],
        preferences: StudyPreferences,
        repository: ContentRepository,
        database: StudyDatabase?,
        onPersisted: @escaping () -> Void
    ) {
        self.course = course
        self.chapters = chapters
        self.allExamQuestions = questions
        self.displayedQuestions = questions
        self.activeQuestionID = questions.first?.id
        self.scopeLabel = scopeLabel
        self.selectedTypes = selectedTypes
        self.blueprint = blueprint
        self.existingRecords = existingRecords
        self.preferences = preferences
        self.repository = repository
        self.database = database
        self.onPersisted = onPersisted
        self.languageMode = course.bilingual ? preferences.languageMode : .zh
    }

    func startTimer() {
        guard timerTask == nil, !isSubmitted else { return }
        timerTask = Task { @MainActor [weak self] in
            while let self, !Task.isCancelled, !self.isSubmitted {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, !self.isSubmitted else { break }
                self.elapsedSec += 1
                if self.blueprint.timeLimitMinutes > 0 && self.elapsedSec >= self.blueprint.timeLimitMinutes * 60 {
                    await self.submitExam()
                    break
                }
            }
        }
    }

    func stopTimers() {
        timerTask?.cancel()
        timerTask = nil
        autoNextTask?.cancel()
        autoNextTask = nil
    }

    func isRevealed(_ q: Question) -> Bool {
        isSubmitted || (isInstantCheck && revealedIDs.contains(q.id))
    }

    func selectSingleChoice(_ key: String, for q: Question) {
        guard !isSubmitted else { return }
        if isInstantCheck && revealedIDs.contains(q.id) { return }
        cancelAutoNext()
        answers[q.id] = key
        if isInstantCheck {
            revealedIDs.insert(q.id)
            let isCorrect = ExamEngine.isObjectiveChoiceCorrect(question: q, choice: key)
            emitHaptic(isCorrect ? .correct(nextCounter()) : .wrong(nextCounter()))
            if isCorrect && blueprint.autoNextOnCorrect && canGoNext {
                scheduleAutoNext(from: q.id)
            }
        } else {
            emitHaptic(.selection(nextCounter()))
        }
    }

    func toggleMultiChoice(_ key: String, for q: Question) {
        guard !isSubmitted else { return }
        if isInstantCheck && revealedIDs.contains(q.id) { return }
        var set = multiSelections[q.id] ?? []
        if set.contains(key) { set.remove(key) }
        else { set.insert(key) }
        multiSelections[q.id] = set
        if set.isEmpty {
            answers.removeValue(forKey: q.id)
        } else {
            answers[q.id] = QuizEngine.normalizeMultiAnswer(set.joined())
        }
        emitHaptic(.selection(nextCounter()))
    }

    func checkMultiChoiceInstant(for q: Question) {
        guard isInstantCheck, !revealedIDs.contains(q.id) else { return }
        guard let raw = answers[q.id], !raw.isEmpty else { return }
        revealedIDs.insert(q.id)
        let isCorrect = ExamEngine.isObjectiveChoiceCorrect(question: q, choice: raw)
        emitHaptic(isCorrect ? .correct(nextCounter()) : .wrong(nextCounter()))
        if isCorrect && blueprint.autoNextOnCorrect && canGoNext {
            scheduleAutoNext(from: q.id)
        }
    }

    func revealSubjectiveInstant(for q: Question) {
        guard isInstantCheck else { return }
        revealedIDs.insert(q.id)
        emitHaptic(.selection(nextCounter()))
    }

    func setSelfGrade(_ outcome: SRSOutcome, for q: Question) {
        selfGrades[q.id] = outcome
        emitHaptic(outcome == .mastered ? .correct(nextCounter()) : .wrong(nextCounter()))
        if isSubmitted {
            recomputeAndPersistPostSubmit(updatedQuestionID: q.id, outcome: outcome)
        } else if isInstantCheck {
            revealedIDs.insert(q.id)
            if outcome == .mastered && blueprint.autoNextOnCorrect && canGoNext {
                scheduleAutoNext(from: q.id)
            }
        }
    }

    func toggleFlag(for q: Question) {
        if flaggedIDs.contains(q.id) { flaggedIDs.remove(q.id) }
        else { flaggedIDs.insert(q.id) }
        emitHaptic(.selection(nextCounter()))
    }

    func submitExam() async {
        guard !isSubmitted else { return }
        stopTimers()
        examDateMs = Date().timeIntervalSince1970 * 1000.0
        let builtReport = ExamEngine.gradeExam(
            questions: allExamQuestions,
            chapters: chapters,
            answers: answers,
            selfGrades: selfGrades,
            elapsedSec: elapsedSec,
            scopeLabel: scopeLabel,
            types: selectedTypes,
            dateMs: examDateMs
        )
        self.report = builtReport
        self.isSubmitted = true
        self.showResultSheet = true

        let recordUpdates = ExamEngine.buildStudyRecordUpdates(
            questions: allExamQuestions,
            existingRecords: existingRecords,
            answers: answers,
            selfGrades: selfGrades,
            preset: preferences.srsPreset,
            examDate: preferences.examDate,
            nowMs: examDateMs
        )

        if let database {
            try? await database.saveRecordsBatch(course: course.id, records: recordUpdates, markDirty: true)
            _ = try? await database.saveExamHistoryEntry(course: course.id, entry: builtReport.entry, nowMs: examDateMs)
        }
        onPersisted()
    }

    func applyReviewFilter(_ filter: ReviewFilter) {
        reviewFilter = filter
        let filtered: [Question]
        switch filter {
        case .all:
            filtered = allExamQuestions
        case .missed:
            filtered = allExamQuestions.filter { q in
                let cls = ExamEngine.classifyItem(question: q, answers: answers, selfGrades: selfGrades)
                return cls == .wrong || cls == .blank || cls == .fuzzy
            }
        case .pending:
            filtered = allExamQuestions.filter { q in
                ExamEngine.classifyItem(question: q, answers: answers, selfGrades: selfGrades) == .pending
            }
        }
        displayedQuestions = filtered
        activeQuestionID = filtered.first?.id
    }

    func goPrevious() {
        guard canGoPrevious else { return }
        jumpTo(questionID: displayedQuestions[currentIndex - 1].id)
    }

    func goNext() {
        guard canGoNext else { return }
        jumpTo(questionID: displayedQuestions[currentIndex + 1].id)
    }

    func jumpTo(questionID: String) {
        cancelAutoNext()
        guard displayedQuestions.contains(where: { $0.id == questionID }) else { return }
        isProgrammaticJump = true
        activeQuestionID = questionID
        Task { @MainActor in
            self.isProgrammaticJump = false
        }
    }

    func handleActiveQuestionChanged() {
        if !isProgrammaticJump {
            cancelAutoNext()
        }
    }

    func cancelAutoNext() {
        autoNextTask?.cancel()
        autoNextTask = nil
    }

    func resolveAssetURL(_ relPath: String) -> URL? {
        repository.resolveFileURL(relativePath: relPath)
    }

    private func recomputeAndPersistPostSubmit(updatedQuestionID: String, outcome: SRSOutcome) {
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        let updated = ExamEngine.gradeExam(
            questions: allExamQuestions,
            chapters: chapters,
            answers: answers,
            selfGrades: selfGrades,
            elapsedSec: elapsedSec,
            scopeLabel: scopeLabel,
            types: selectedTypes,
            dateMs: examDateMs
        )
        self.report = updated

        if let database {
            var rec = existingRecords[updatedQuestionID] ?? StudyRecord()
            QuizEngine.applySubjectiveOutcome(
                record: &rec,
                outcome: outcome,
                preset: preferences.srsPreset,
                examDate: preferences.examDate,
                nowMs: nowMs
            )
            let cid = course.id
            let callback = onPersisted
            Task {
                try? await database.saveRecord(course: cid, qid: updatedQuestionID, record: rec, markDirty: true)
                _ = try? await database.saveExamHistoryEntry(course: cid, entry: updated.entry, nowMs: nowMs)
                await MainActor.run { callback() }
            }
        }
    }

    private func scheduleAutoNext(from qid: String) {
        let delayMs = max(250, min(preferences.autoNextDelayMs, 2000))
        autoNextTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(delayMs))
            guard !Task.isCancelled else { return }
            guard self.activeQuestionID == qid, self.canGoNext else { return }
            self.goNext()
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
