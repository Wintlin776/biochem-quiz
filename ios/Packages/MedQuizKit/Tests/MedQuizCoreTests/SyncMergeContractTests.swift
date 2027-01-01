import Foundation
@testable import MedQuizCore
import Testing

private struct SyncMergeFixtureFile: Decodable {
    struct RecordCase: Decodable {
        let name: String
        let a: [String: JSONValue]
        let b: [String: JSONValue]
        let expected: [String: JSONValue]
    }
    struct ExamCase: Decodable {
        let name: String
        let existing: [ExamHistoryEntry]
        let incoming: [ExamHistoryEntry]
        let expected: [ExamHistoryEntry]
    }
    struct MemoryCase: Decodable {
        let name: String
        let existing: MemorySnapshot
        let incoming: MemorySnapshot
        let minUpdatedAt: Double
        let expected: MemorySnapshot
    }

    let mergeRecordCases: [RecordCase]
    let mergeExamHistoryCases: [ExamCase]
    let mergeMemoriesCases: [MemoryCase]
}

@Suite("SyncMerge Cross-Language Contract")
struct SyncMergeContractTests {
    private func loadFixtures() throws -> SyncMergeFixtureFile {
        guard let url = Bundle.module.url(forResource: "sync-merge-fixtures", withExtension: "json", subdirectory: "Fixtures") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try JSONDecoder().decode(SyncMergeFixtureFile.self, from: Data(contentsOf: url))
    }

    @Test("Matches sync-merge.js record merging semantics exactly")
    func mergeRecordParity() throws {
        let fixtures = try loadFixtures()
        for tc in fixtures.mergeRecordCases {
            let actual = SyncMerge.mergeRecord(tc.a, tc.b)
            #expect(actual == tc.expected, "Mismatch in record case: \(tc.name)")
        }
    }

    @Test("Matches sync-merge.js examHistory merging semantics exactly")
    func mergeExamHistoryParity() throws {
        let fixtures = try loadFixtures()
        for tc in fixtures.mergeExamHistoryCases {
            let actual = SyncMerge.mergeExamHistory(tc.existing, tc.incoming, limit: 20)
            #expect(actual == tc.expected, "Mismatch in exam case: \(tc.name)")
        }
    }

    @Test("Matches sync-merge.js memory snapshot merging with scoped pref timestamps")
    func mergeMemoriesParity() throws {
        let fixtures = try loadFixtures()
        for tc in fixtures.mergeMemoriesCases {
            let actual = SyncMerge.mergeMemories(tc.existing, tc.incoming, minUpdatedAt: tc.minUpdatedAt)
            #expect(actual == tc.expected, "Mismatch in memory case: \(tc.name)")
        }
    }
}
