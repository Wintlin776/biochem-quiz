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
}
