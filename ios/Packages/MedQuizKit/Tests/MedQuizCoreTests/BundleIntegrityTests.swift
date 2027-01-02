import Foundation
@testable import MedQuizCore
import Testing

@Suite("Content Bundle Integrity")
struct BundleIntegrityTests {
    static func repoContentBundleURL() -> URL {
        // File path: <repo>/ios/Packages/MedQuizKit/Tests/MedQuizCoreTests/BundleIntegrityTests.swift
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // MedQuizCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // MedQuizKit
            .deletingLastPathComponent() // Packages
            .deletingLastPathComponent() // ios
            .appendingPathComponent("GeneratedBundle/ContentBundle", isDirectory: true)
        return url
    }

    @Test("Loads all 5 courses (6,553 questions) and vocab (2,399 entries)")
    func loadsFullBundle() throws {
        let bundleURL = Self.repoContentBundleURL()
        #expect(FileManager.default.fileExists(atPath: bundleURL.appendingPathComponent("content-index.json").path))

        let repo = ContentRepository(bundleRootURL: bundleURL)
        let index = try repo.loadContentIndex()
        #expect(index.courses.count == 5)
        #expect(index.schemaVersion == 1)
        #expect(index.source.owner == "Wintlin776")
        #expect(index.source.repo == "biochem-quiz")

        var totalQuestions = 0
        for course in index.courses {
            let manifest = try repo.loadCourseManifest(courseID: course.id)
            #expect(manifest.chapters.count == course.chapterCount)
            let questions = try repo.loadAllQuestions(courseID: course.id)
            #expect(questions.count == course.totalQuestions)
            totalQuestions += questions.count
        }
        #expect(totalQuestions == 6553)

        let vocabManifest = try repo.loadVocabManifest()
        #expect(vocabManifest.entryCount == 2399)
        let vocabEntries = try repo.loadAllVocabEntries()
        #expect(vocabEntries.count == 2399)

        // Verify referenced question images exist inside ContentBundle
        let biochemCh15 = try repo.loadQuestions(courseID: .biochem, chapter: 15)
        let imgQ = biochemCh15.first { !($0.images ?? []).isEmpty }
        #expect(imgQ != nil)
        if let firstImg = imgQ?.images?.first {
            #expect(repo.resolveFileURL(relativePath: firstImg) != nil)
        }
    }
}
