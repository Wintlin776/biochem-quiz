import Foundation
@testable import MedQuizCore
import Testing

@Suite("QuizEngine & QuestionFilter")
struct QuizEngineTests {
    private func sampleQuestions() -> [Question] {
        [
            Question(
                id: "q-a1", chapter: 1, type: "mcq", subType: "A1", num: 1,
                stem: "单选题", stemEn: "Single", options: ["A": "甲", "B": "乙"], optionsEn: nil,
                answer: "B", answerEn: nil, explanation: "解析", explanationEn: nil,
                groupId: nil, groupPrompt: nil, subtopic: "基础", page: nil, answerRecovered: false, images: nil
            ),
            Question(
                id: "q-x", chapter: 1, type: "mcq", subType: "X", num: 2,
                stem: "多选题", stemEn: nil, options: ["A": "1", "B": "2", "C": "3", "D": "4", "E": "5"], optionsEn: nil,
                answer: "DE", answerEn: nil, explanation: "解析", explanationEn: nil,
                groupId: nil, groupPrompt: nil, subtopic: "进阶", page: nil, answerRecovered: false, images: nil
            ),
            Question(
                id: "q-term", chapter: 2, type: "term", subType: "名词解释", num: 1,
                stem: "蛋白质一级结构", stemEn: "primary structure", options: nil, optionsEn: nil,
                answer: "氨基酸排列顺序", answerEn: nil, explanation: nil, explanationEn: nil,
                groupId: nil, groupPrompt: nil, subtopic: nil, page: nil, answerRecovered: false, images: nil
            ),
        ]
    }

    @Test("Classifies and grades single-choice, multi-choice, and subjective questions")
    func grading() {
        let qs = sampleQuestions()
        #expect(QuizEngine.kind(for: qs[0]) == .singleChoice)
        #expect(QuizEngine.kind(for: qs[1]) == .multiChoice)
        #expect(QuizEngine.kind(for: qs[2]) == .subjective)

        #expect(QuizEngine.gradeSingleChoice(question: qs[0], selectedKey: "b") == true)
        #expect(QuizEngine.gradeSingleChoice(question: qs[0], selectedKey: "A") == false)
        #expect(QuizEngine.normalizeMultiAnswer("e d d") == "DE")
        #expect(QuizEngine.gradeMultiChoice(question: qs[1], selectedKeys: ["E", "D"]) == true)
        #expect(QuizEngine.gradeMultiChoice(question: qs[1], selectedKeys: ["D"]) == false)

        let now = 1_700_000_000_000.0
        var rec = StudyRecord()
        QuizEngine.applyObjectiveAnswer(record: &rec, choice: "A", isCorrect: false, nowMs: now)
        #expect(rec.status == "wrong")
        #expect(rec.attempts == 1)
        #expect(rec.wrongCount == 1)
        #expect(QuizEngine.isDueForReview(rec, nowMs: now + 1))

        QuizEngine.applyObjectiveAnswer(record: &rec, choice: "B", isCorrect: true, nowMs: now + 1000)
        #expect(rec.status == "mastered")
        #expect(rec.attempts == 2)
        #expect(rec.wrongCount == 1)
        #expect(rec.wrongResolved == true)
        #expect(rec.intervalDays == 3)
    }

    @Test("Maintains tombstone-safe tags capped at 10 and filters properly")
    func tagsAndFilters() {
        var rec = StudyRecord()
        for i in 1...12 {
            QuizEngine.setTag(record: &rec, tag: "t\(i)", active: true, nowMs: Double(i * 100))
        }
        #expect(rec.tags.count == SyncMerge.maxTagsPerQuestion)
        #expect(rec.tagMeta["t1"]?.active == false)

        QuizEngine.setTag(record: &rec, tag: "t12", active: false, nowMs: 2000)
        #expect(!rec.tags.contains("t12"))
        #expect(rec.tagMeta["t12"] == TagMetaEntry(active: false, ts: 2000))

        QuizEngine.toggleBookmark(record: &rec, nowMs: 2100)
        QuizEngine.toggleOutOfScope(record: &rec, nowMs: 2200)
        let qs = sampleQuestions()
        let records = ["q-a1": rec]

        let hidden = QuestionFilterEngine.filter(
            questions: qs,
            records: records,
            criteria: QuestionFilterCriteria(hideOutOfScope: true)
        )
        #expect(hidden.count == 2)

        let bookmarked = QuestionFilterEngine.filter(
            questions: qs,
            records: records,
            criteria: QuestionFilterCriteria(statusFilter: .bookmarked, hideOutOfScope: false)
        )
        #expect(bookmarked.map(\.id) == ["q-a1"])

        let stats = QuestionFilterEngine.computeStats(questions: qs, records: records)
        #expect(stats.total == 3)
        #expect(stats.bookmarked == 1)
        #expect(stats.outOfScope == 1)
    }

    @Test("CourseFilterMemory defaults to MCQ and round-trips through Codable")
    func courseFilterMemoryRoundTrip() throws {
        let def = CourseFilterMemory()
        #expect(def.statusFilter == .all)
        #expect(def.typeFilter == "mcq")
        #expect(def.shuffleOrder == false)

        let custom = CourseFilterMemory(statusFilter: .wrong, typeFilter: "A1", shuffleOrder: true)
        let data = try JSONEncoder().encode(custom)
        let decoded = try JSONDecoder().decode(CourseFilterMemory.self, from: data)
        #expect(decoded == custom)
    }

    @Test("QuizSessionState defaults to redoable practice mode even for previously answered records")
    func sessionStateDefaultsToPracticeRedo() {
        let qs = sampleQuestions()
        let single = qs[0]
        let multi = qs[1]
        let subjective = qs[2]

        let savedMastered = StudyRecord(status: "mastered", userChoice: .string("B"), attempts: 1)
        let savedWrong = StudyRecord(status: "wrong", userChoice: .string("D"), attempts: 1, wrongCount: 1)
        let savedFuzzy = StudyRecord(status: "fuzzy", attempts: 1)

        var state = QuizSessionState()
        #expect(state.mode == .practice)
        #expect(QuizSessionMode.practice.displayName == "做题模式")
        #expect(QuizSessionMode.study.displayName == "背题模式")

        // Previously mastered single-choice, wrong multi-choice, and fuzzy subjective all start unrevealed & redoable.
        #expect(state.isAnsweredInSession(single) == false)
        #expect(state.isRevealed(single) == false)
        #expect(state.displayedChoiceString(for: single) == "")
        #expect(state.canInteractWithOptions(single) == true)
        #expect(state.canRedoInSession(single) == false)

        #expect(state.isAnsweredInSession(multi) == false)
        #expect(state.isRevealed(multi) == false)
        #expect(state.displayedChoiceString(for: multi) == "")
        #expect(state.canInteractWithOptions(multi) == true)

        #expect(state.isAnsweredInSession(subjective) == false)
        #expect(state.isRevealed(subjective) == false)
        #expect(state.activeSubjectiveGradeStatus(for: subjective, record: savedFuzzy) == nil)
        #expect(state.canInteractWithOptions(subjective) == false)

        // Multi-selection and submission lock only that question inside the current session.
        #expect(state.toggleMultiSelection("D", for: multi) == true)
        #expect(state.toggleMultiSelection("E", for: multi) == true)
        #expect(state.multiSelections[multi.id] == ["D", "E"])

        state.recordObjectiveSubmission(choice: "DE", for: multi.id)
        #expect(state.multiSelections[multi.id] == nil)
        #expect(state.isAnsweredInSession(multi) == true)
        #expect(state.isRevealed(multi) == true)
        #expect(state.displayedChoiceString(for: multi) == "DE")
        #expect(state.canInteractWithOptions(multi) == false)
        #expect(state.canRedoInSession(multi) == true)
        #expect(state.toggleMultiSelection("A", for: multi) == false)

        // Switching to study mode reveals all items, locks interaction, and suppresses displayedChoiceString.
        state.mode = .study
        #expect(state.isRevealed(single) == true)
        #expect(state.isRevealed(multi) == true)
        #expect(state.isRevealed(subjective) == true)
        #expect(state.canInteractWithOptions(single) == false)
        #expect(state.canInteractWithOptions(multi) == false)
        #expect(state.displayedChoiceString(for: single) == "")
        #expect(state.displayedChoiceString(for: multi) == "")
        #expect(state.activeSubjectiveGradeStatus(for: subjective, record: savedFuzzy) == "fuzzy")
        #expect(state.canRedoInSession(multi) == false)

        // Switching back to practice mode keeps in-session submitted choice and hides unanswered questions again.
        state.mode = .practice
        #expect(state.isRevealed(single) == false)
        #expect(state.canInteractWithOptions(single) == true)
        #expect(state.isRevealed(multi) == true)
        #expect(state.displayedChoiceString(for: multi) == "DE")
        #expect(state.isRevealed(subjective) == false)
        #expect(state.activeSubjectiveGradeStatus(for: subjective, record: savedFuzzy) == nil)

        // Subjective reveal & grade, then clearSessionState resets only session state.
        state.revealSubjective(for: subjective.id)
        #expect(state.isRevealed(subjective) == true)
        #expect(state.canRedoInSession(subjective) == true)
        state.recordSubjectiveOutcome(.mastered, for: subjective.id)
        #expect(state.activeSubjectiveGradeStatus(for: subjective, record: savedFuzzy) == "mastered")

        state.clearSessionState(for: multi.id)
        #expect(state.isAnsweredInSession(multi) == false)
        #expect(state.isRevealed(multi) == false)
        #expect(state.displayedChoiceString(for: multi) == "")
        #expect(state.canInteractWithOptions(multi) == true)

        state.clearSessionState(for: subjective.id)
        #expect(state.isRevealed(subjective) == false)
        #expect(state.activeSubjectiveGradeStatus(for: subjective, record: savedFuzzy) == nil)

        // Sanity check historical records remain unused by practice-mode state.
        #expect(savedMastered.userChoice == .string("B"))
        #expect(savedWrong.userChoice == .string("D"))
    }

    @Test("AIQuestionContext hides historical userChoice when spoilerFree is true")
    func aiContextHidesUserChoiceWhenSpoilerFree() {
        let course = CourseIndexEntry(
            id: .biochem,
            name: "生物化学",
            shortName: "生化",
            bilingual: true,
            syncEndpoint: "/api/sync",
            syncNamespace: "sync:v1:",
            manifestPath: "data/manifest.json",
            shardPattern: "data/shards/ch{chapter}.json",
            chapterCount: 10,
            totalQuestions: 100
        )
        let q = sampleQuestions()[0]
        let rec = StudyRecord(status: "wrong", userChoice: .string("A"), attempts: 1, wrongCount: 1)

        let spoilerFreeCtx = AIQuestionContext.make(
            course: course,
            question: q,
            chapterTitle: "第一章",
            record: rec,
            spoilerFree: true
        )
        #expect(spoilerFreeCtx.userChoice == nil)
        #expect(spoilerFreeCtx.answer == nil)
        #expect(spoilerFreeCtx.explanation == nil)

        let revealedCtx = AIQuestionContext.make(
            course: course,
            question: q,
            chapterTitle: "第一章",
            record: rec,
            spoilerFree: false
        )
        #expect(revealedCtx.userChoice == "A")
        #expect(revealedCtx.answer == "B")
        #expect(revealedCtx.explanation == "解析")
    }
}
