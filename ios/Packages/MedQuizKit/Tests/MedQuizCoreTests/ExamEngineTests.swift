import Foundation
import Testing
@testable import MedQuizCore

private final class RecordingMockTransport: HTTPTransport, @unchecked Sendable {
    var lastMethod: String?
    var lastBody: Data?

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lastMethod = request.httpMethod
        lastBody = request.httpBody
        let responseJSON = #"{"ok":true,"backend":"d1","exists":true,"rev":5,"epoch":1}"#
        let http = HTTPURLResponse(
            url: request.url!,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (Data(responseJSON.utf8), http)
    }
}

@Suite("ExamEngine & History Sync")
struct ExamEngineTests {
    private let sampleChapters: [ChapterInfo] = [
        ChapterInfo(chapter: 1, part: 1, partTitle: "上篇", title: "第一章 绪论", counts: nil, subtopics: nil),
        ChapterInfo(chapter: 2, part: 2, partTitle: "下篇", title: "第二章 代谢", counts: nil, subtopics: nil),
    ]

    private func makeQuestion(
        id: String,
        chapter: Int,
        num: Int,
        type: String = "mcq",
        subType: String? = "A1",
        groupId: String? = nil,
        answer: String = "A"
    ) -> Question {
        Question(
            id: id,
            chapter: chapter,
            type: type,
            subType: subType,
            num: num,
            stem: "题干 \(id)",
            stemEn: nil,
            options: type == "mcq" ? ["A": "甲", "B": "乙", "C": "丙", "D": "丁"] : nil,
            optionsEn: nil,
            answer: answer,
            answerEn: nil,
            explanation: nil,
            explanationEn: nil,
            groupId: groupId,
            groupPrompt: nil,
            subtopic: nil,
            page: nil,
            answerRecovered: nil,
            images: nil
        )
    }

    @Test("Atomic B1 group sampling never splits grouped questions")
    func atomicSampling() {
        let pool = [
            makeQuestion(id: "g1-a", chapter: 1, num: 1, subType: "B1", groupId: "b1-1"),
            makeQuestion(id: "g1-b", chapter: 1, num: 2, subType: "B1", groupId: "b1-1"),
            makeQuestion(id: "g2-a", chapter: 1, num: 3, subType: "B1", groupId: "b1-2"),
            makeQuestion(id: "g2-b", chapter: 1, num: 4, subType: "B1", groupId: "b1-2"),
        ]
        let picked = ExamEngine.sampleAtomicQuestions(pool: pool, targetSize: 2, seed: 42)
        #expect(picked.count == 2)
        let groups = Set(picked.compactMap(\.groupId))
        #expect(groups.count == 1)
        #expect(picked[0].num! < picked[1].num!)
    }

    @Test("Scope filtering covers all, part, chapters, wrongOnly, and weakChapters")
    func scopeFiltering() {
        let q1 = makeQuestion(id: "q1", chapter: 1, num: 1, subType: "A1")
        let q2 = makeQuestion(id: "q2", chapter: 2, num: 1, subType: "X", answer: "AC")
        let q3 = makeQuestion(id: "q3", chapter: 2, num: 2, type: "short", subType: "简答题", answer: "要点")
        let records: [String: StudyRecord] = [
            "q1": StudyRecord(status: "wrong", wrongResolved: false, outOfScope: false),
            "q2": StudyRecord(status: "mastered", outOfScope: true),
        ]

        let allNoOOS = ExamEngine.buildPool(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            records: records,
            blueprint: ExamBlueprint(scope: .all, selectedTypes: [], excludeOutOfScope: true)
        )
        #expect(allNoOOS.map(\.id) == ["q1", "q3"])

        let part2 = ExamEngine.buildPool(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            records: records,
            blueprint: ExamBlueprint(scope: .part(2, "下篇"), selectedTypes: [], excludeOutOfScope: false)
        )
        #expect(part2.map(\.id) == ["q2", "q3"])

        let ch1 = ExamEngine.buildPool(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            records: records,
            blueprint: ExamBlueprint(scope: .chapters([1]), selectedTypes: ["A1"])
        )
        #expect(ch1.map(\.id) == ["q1"])

        let wrong = ExamEngine.buildPool(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            records: records,
            blueprint: ExamBlueprint(scope: .wrongOnly, selectedTypes: [])
        )
        #expect(wrong.map(\.id) == ["q1"])

        let weak = ExamEngine.buildPool(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            records: records,
            blueprint: ExamBlueprint(scope: .weakChapters, selectedTypes: []),
            weakChapterNumbers: [1]
        )
        #expect(weak.map(\.id) == ["q1"])
    }

    @Test("Grading matches app.js computeExamSummary and merges pending-to-graded history")
    func gradingAndMerge() {
        let q1 = makeQuestion(id: "q1", chapter: 1, num: 1, subType: "A1", answer: "A")
        let q2 = makeQuestion(id: "q2", chapter: 1, num: 2, subType: "X", answer: "AC")
        let q3 = makeQuestion(id: "q3", chapter: 2, num: 1, type: "short", subType: "简答题", answer: "要点")

        let pendingReport = ExamEngine.gradeExam(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            answers: ["q1": "A", "q2": "ca"],
            selfGrades: [:],
            elapsedSec: 120,
            scopeLabel: "全书范围",
            types: ["A1", "X", "简答题"],
            dateMs: 1_700_000_000_000
        )
        #expect(pendingReport.objectiveTotal == 2)
        #expect(pendingReport.objectiveCorrect == 2)
        #expect(pendingReport.subjectiveTotal == 1)
        #expect(pendingReport.pendingSelfGrade == 1)
        #expect(pendingReport.score == 100)
        #expect(pendingReport.missedIDs.isEmpty)

        let gradedReport = ExamEngine.gradeExam(
            questions: [q1, q2, q3],
            chapters: sampleChapters,
            answers: ["q1": "A", "q2": "CA"],
            selfGrades: ["q3": .unmastered],
            elapsedSec: 120,
            scopeLabel: "全书范围",
            types: ["A1", "X", "简答题"],
            dateMs: 1_700_000_000_000
        )
        #expect(gradedReport.pendingSelfGrade == 0)
        #expect(gradedReport.score == 67)
        #expect(gradedReport.missedIDs == ["q3"])

        let merged = SyncMerge.mergeExamHistory([pendingReport.entry], [gradedReport.entry])
        #expect(merged.count == 1)
        #expect(merged[0].pendingSelfGrade == 0)
        #expect(merged[0].fields["score"]?.intValue == 67)
    }

    @Test("saveExamHistoryEntry marks meta_dirty so CloudSyncService uploads history without dirty records")
    func examHistoryDirtySync() async throws {
        let db = try StudyDatabase(inMemory: true)
        let entry = ExamHistoryEntry(fields: [
            "date": .number(1_700_000_123_000),
            "scopeLabel": .string("全书范围"),
            "total": .number(10),
            "correct": .number(8),
            "score": .number(80),
            "pendingSelfGrade": .number(0),
        ])
        _ = try await db.saveExamHistoryEntry(course: .biochem, entry: entry)

        let before = try await db.loadCourseSyncState(course: .biochem)
        #expect(before.hasDirtyMeta == true)
        #expect(before.memory.examHistory.count == 1)

        // Advance rev so only meta_dirty triggers PUT upload
        try await db.markSyncCursor(course: .biochem, clearedDirtyIDs: [], sentUpdatedAtByID: [:], newRev: 3, newEpoch: 1)
        _ = try await db.saveExamHistoryEntry(course: .biochem, entry: entry)

        let transport = RecordingMockTransport()
        let sync = CloudSyncService(baseURL: "https://example.invalid", transport: transport)
        let course = CourseIndexEntry(
            id: .biochem,
            name: "生物化学",
            shortName: "生化",
            bilingual: true,
            syncEndpoint: "/api/sync",
            syncNamespace: "sync:v1:",
            manifestPath: "data/manifest.json",
            shardPattern: "data/shards/ch{num}.json",
            chapterCount: 1,
            totalQuestions: 10
        )
        let result = await sync.syncCourse(course, passphrase: "valid-test-passphrase", database: db)
        if case .synced(_, let rev, _, _, _) = result {
            #expect(rev == 5)
        } else {
            Issue.record("Expected .synced result, got \(result)")
        }
        #expect(transport.lastMethod == "PUT")
        let after = try await db.loadCourseSyncState(course: .biochem)
        #expect(after.hasDirtyMeta == false)
    }
}
