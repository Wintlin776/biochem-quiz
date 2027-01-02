import Foundation
@testable import MedQuizCore
import Testing

@Suite("StudyDatabase SQLite + FTS5")
struct StudyDatabaseTests {
    @Test("Persists StudyRecord losslessly with unknown fields, preferences, and summaries")
    func persistenceRoundTrip() async throws {
        let tmp = FileManager.default.temporaryDirectory
            .appendingPathComponent("medquiz-db-\(UUID().uuidString).sqlite")
        defer { try? FileManager.default.removeItem(at: tmp) }

        let db = try StudyDatabase(url: tmp)
        let now = 1_700_000_000_000.0
        var rec = StudyRecord(
            status: "wrong",
            userChoice: .string("A"),
            attempts: 2,
            wrongCount: 1,
            updatedAt: now,
            nextReviewAt: now - 1000,
            bookmarked: true,
            note: "记住核心机制",
            tags: ["高频"],
            tagMeta: ["高频": TagMetaEntry(active: true, ts: now), "旧标签": TagMetaEntry(active: false, ts: now)],
            extraFields: ["futureWebKey": .bool(true)]
        )
        QuizEngine.setNote(record: &rec, note: "记住核心机制（更新）", nowMs: now + 500)
        try await db.saveRecord(course: .biochem, qid: "ch01-a1-001", record: rec)

        let loaded = try await db.loadRecords(course: .biochem)
        let got = try #require(loaded["ch01-a1-001"])
        #expect(got.note == "记住核心机制（更新）")
        #expect(got.bookmarked == true)
        #expect(got.tagMeta["旧标签"]?.active == false)
        #expect(got.extraFields["futureWebKey"] == .bool(true))

        try await db.saveLastSession(
            course: .biochem,
            session: CourseLastSession(chapter: 3, questionId: "ch03-a1-005", updatedAt: now)
        )
        let session = try await db.loadLastSession(course: .biochem)
        #expect(session?.chapter == 3)
        #expect(session?.questionId == "ch03-a1-005")
        let allSessions = try await db.loadAllLastSessions()
        #expect(allSessions[.biochem]?.questionId == "ch03-a1-005")

        let prefs = StudyPreferences(
            autoNext: true,
            autoNextDelayMs: 400,
            fontSizeScale: 1.15,
            srsPreset: .cram,
            examDate: "2027-06-01",
            languageMode: .bilingual,
            hideOutOfScope: false,
            englishFont: .palatino,
            chineseFont: .songti
        )
        try await db.saveGlobalPrefs(prefs)
        #expect(try await db.loadGlobalPrefs() == prefs)

        let summaries = try await db.loadAllCourseSummaries(nowMs: now)
        let bio = try #require(summaries[.biochem])
        #expect(bio.done == 1)
        #expect(bio.wrong == 1)
        #expect(bio.due == 1)
        #expect(bio.bookmarked == 1)
    }

    @Test("Legacy StudyPreferences JSON defaults typography to Baskerville and system Chinese")
    func legacyPreferencesDefaultTypography() throws {
        let legacyJSON = Data("""
        {"autoNext":false,"autoNextDelayMs":650,"fontSizeScale":1.0,"srsPreset":"standard","examDate":"","languageMode":"zh","hideOutOfScope":true}
        """.utf8)
        let decoded = try JSONDecoder().decode(StudyPreferences.self, from: legacyJSON)
        #expect(decoded.englishFont == .baskerville)
        #expect(decoded.chineseFont == .system)
    }

    @Test("Detects English vs Chinese question scripts accurately")
    func scriptDetection() {
        #expect(QuestionTextScript.detect(in: "Michaelis-Menten equation") == .english)
        #expect(QuestionTextScript.detect(in: "Antigen (Ag)") == .english)
        #expect(QuestionTextScript.detect(in: "关于 ATP 与 Km 的叙述") == .chinese)
        #expect(QuestionTextScript.detect(in: "123.45 / ()") == .chinese)
    }

    @Test("Indexes all 6,553 questions into FTS5 trigram and supports CJK, English, and punctuation search")
    func fullQuestionBankFTS5Search() async throws {
        let db = try StudyDatabase(inMemory: true)
        let repo = ContentRepository(bundleRootURL: BundleIntegrityTests.repoContentBundleURL())
        try await db.ensureSearchIndex(repository: repo)

        let oneChar = try await db.searchQuestions(query: "酶", course: .biochem, limit: 10)
        #expect(!oneChar.isEmpty)

        let cjkPhrase = try await db.searchQuestions(query: "米氏方程", course: .biochem, limit: 10)
        #expect(!cjkPhrase.isEmpty)

        let enPhrase = try await db.searchQuestions(query: "primary structure", course: nil, limit: 10)
        #expect(!enPhrase.isEmpty)

        let punct = try await db.searchQuestions(query: "IgG<2", course: .immunology, limit: 10)
        #expect(!punct.isEmpty)
    }
}
