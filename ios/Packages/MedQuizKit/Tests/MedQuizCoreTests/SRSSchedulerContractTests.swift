import Foundation
@testable import MedQuizCore
import Testing

private struct SRSFixtureFile: Decodable {
    struct StateInput: Decodable {
        let correctStreak: Int
        let intervalDays: Double
        let lastReviewedAt: Double
        let nextReviewAt: Double
        let wrongResolved: Bool
        let examCompressed: Bool
    }
    struct Case: Decodable {
        let name: String
        let input: StateInput
        let outcome: SRSOutcome
        let srsPreset: SRSPreset
        let examDate: String
        let now: Double
        let expected: StateInput
    }
    let timeZone: String
    let cases: [Case]
}

@Suite("SRSScheduler Cross-Language Contract")
struct SRSSchedulerContractTests {
    @Test("Matches app.js scheduleNextReview across all presets, streaks, and exam dates")
    func scheduleNextReviewParity() throws {
        guard let url = Bundle.module.url(forResource: "srs-scheduler-fixtures", withExtension: "json", subdirectory: "Fixtures") else {
            throw CocoaError(.fileNoSuchFile)
        }
        let fixtures = try JSONDecoder().decode(SRSFixtureFile.self, from: Data(contentsOf: url))
        let tz = try #require(TimeZone(identifier: fixtures.timeZone))

        for tc in fixtures.cases {
            var rec = StudyRecord(
                correctStreak: tc.input.correctStreak,
                intervalDays: tc.input.intervalDays,
                lastReviewedAt: tc.input.lastReviewedAt,
                nextReviewAt: tc.input.nextReviewAt,
                wrongResolved: tc.input.wrongResolved,
                examCompressed: tc.input.examCompressed
            )
            SRSScheduler.scheduleNextReview(
                record: &rec,
                outcome: tc.outcome,
                preset: tc.srsPreset,
                examDate: tc.examDate,
                nowMs: tc.now,
                timeZone: tz
            )
            #expect(rec.correctStreak == tc.expected.correctStreak, "correctStreak mismatch: \(tc.name)")
            #expect(rec.intervalDays == tc.expected.intervalDays, "intervalDays mismatch: \(tc.name)")
            #expect(rec.lastReviewedAt == tc.expected.lastReviewedAt, "lastReviewedAt mismatch: \(tc.name)")
            #expect(rec.nextReviewAt == tc.expected.nextReviewAt, "nextReviewAt mismatch: \(tc.name)")
            #expect(rec.wrongResolved == tc.expected.wrongResolved, "wrongResolved mismatch: \(tc.name)")
            #expect((rec.examCompressed ?? false) == tc.expected.examCompressed, "examCompressed mismatch: \(tc.name)")
        }
    }
}
