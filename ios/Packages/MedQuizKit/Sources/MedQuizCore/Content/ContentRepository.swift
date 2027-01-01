import Foundation

public enum ContentRepositoryError: Error, LocalizedError, Sendable {
    case missingContentIndex
    case courseNotFound(CourseID)
    case missingFile(String)
    case invalidData(String)

    public var errorDescription: String? {
        switch self {
        case .missingContentIndex:
            return "未找到题库索引文件 content-index.json"
        case .courseNotFound(let id):
            return "未找到学科配置：\(id.rawValue)"
        case .missingFile(let rel):
            return "缺少题库文件：\(rel)"
        case .invalidData(let rel):
            return "题库文件格式无效：\(rel)"
        }
    }
}

/// Two-tier read-only content loader: checks the writable GitHub/mirror overlay first,
/// falling back per-file to the app's bundled `ContentBundle`.
public final class ContentRepository: Sendable {
    public let bundleRootURL: URL
    public let overlayRootURL: URL?

    private static let decoder = JSONDecoder()

    public init(bundleRootURL: URL, overlayRootURL: URL? = nil) {
        self.bundleRootURL = bundleRootURL
        self.overlayRootURL = overlayRootURL
    }

    public static func defaultOverlayRootURL() -> URL {
        let fm = FileManager.default
        let appSupport = (try? fm.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )) ?? fm.temporaryDirectory
        return appSupport
            .appendingPathComponent("MedQuizContent", isDirectory: true)
            .appendingPathComponent("active", isDirectory: true)
    }

    public func isUsingOverlay() -> Bool {
        guard let overlayRootURL else { return false }
        let overlayIndexURL = overlayRootURL.appendingPathComponent("content-index.json")
        guard let overlayData = try? Data(contentsOf: overlayIndexURL),
              let overlayIndex = try? Self.decoder.decode(ContentIndex.self, from: overlayData) else {
            return false
        }
        let bundleIndexURL = bundleRootURL.appendingPathComponent("content-index.json")
        guard let bundleData = try? Data(contentsOf: bundleIndexURL),
              let bundleIndex = try? Self.decoder.decode(ContentIndex.self, from: bundleData) else {
            return true
        }
        return overlayIndex.contentHash != bundleIndex.contentHash
    }

    public func resolveFileURL(relativePath: String) -> URL? {
        let clean = relativePath.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !clean.isEmpty, !clean.contains(".."), !clean.contains("\\") else {
            return nil
        }
        let fm = FileManager.default
        if let overlayRootURL {
            let candidate = overlayRootURL.appendingPathComponent(clean)
            if fm.fileExists(atPath: candidate.path) {
                return candidate
            }
        }
        let bundled = bundleRootURL.appendingPathComponent(clean)
        if fm.fileExists(atPath: bundled.path) {
            return bundled
        }
        return nil
    }

    public func loadData(relativePath: String) throws -> Data {
        guard let url = resolveFileURL(relativePath: relativePath) else {
            throw ContentRepositoryError.missingFile(relativePath)
        }
        return try Data(contentsOf: url)
    }

    public func loadContentIndex() throws -> ContentIndex {
        guard let url = resolveFileURL(relativePath: "content-index.json") else {
            throw ContentRepositoryError.missingContentIndex
        }
        let data = try Data(contentsOf: url)
        do {
            return try Self.decoder.decode(ContentIndex.self, from: data)
        } catch {
            throw ContentRepositoryError.invalidData("content-index.json")
        }
    }

    public func loadCourseManifest(courseID: CourseID) throws -> CourseManifest {
        let index = try loadContentIndex()
        guard let course = index.courses.first(where: { $0.id == courseID }) else {
            throw ContentRepositoryError.courseNotFound(courseID)
        }
        let data = try loadData(relativePath: course.manifestPath)
        do {
            return try Self.decoder.decode(CourseManifest.self, from: data)
        } catch {
            throw ContentRepositoryError.invalidData(course.manifestPath)
        }
    }

    public func loadQuestions(courseID: CourseID, chapter: Int) throws -> [Question] {
        let index = try loadContentIndex()
        guard let course = index.courses.first(where: { $0.id == courseID }) else {
            throw ContentRepositoryError.courseNotFound(courseID)
        }
        let rel = course.shardRelativePath(forChapter: chapter)
        let data = try loadData(relativePath: rel)
        do {
            return try Self.decoder.decode([Question].self, from: data)
        } catch {
            throw ContentRepositoryError.invalidData(rel)
        }
    }

    public func loadAllQuestions(courseID: CourseID) throws -> [Question] {
        let manifest = try loadCourseManifest(courseID: courseID)
        var all: [Question] = []
        all.reserveCapacity(manifest.meta.totalQuestions)
        for chapter in manifest.chapters {
            all.append(contentsOf: try loadQuestions(courseID: courseID, chapter: chapter.chapter))
        }
        return all
    }

    public func loadVocabManifest() throws -> VocabManifest {
        let index = try loadContentIndex()
        let data = try loadData(relativePath: index.vocab.manifestPath)
        do {
            return try Self.decoder.decode(VocabManifest.self, from: data)
        } catch {
            throw ContentRepositoryError.invalidData(index.vocab.manifestPath)
        }
    }

    public func loadVocabEntries(subject: String) throws -> [VocabEntry] {
        let index = try loadContentIndex()
        let rel = index.vocab.shardRelativePath(forSubject: subject)
        let data = try loadData(relativePath: rel)
        do {
            return try Self.decoder.decode([VocabEntry].self, from: data)
        } catch {
            throw ContentRepositoryError.invalidData(rel)
        }
    }

    public func loadAllVocabEntries() throws -> [VocabEntry] {
        let manifest = try loadVocabManifest()
        var all: [VocabEntry] = []
        var seenIDs = Set<String>()
        all.reserveCapacity(manifest.entryCount)
        for subject in manifest.subjects.keys.sorted() {
            for entry in try loadVocabEntries(subject: subject) {
                if seenIDs.insert(entry.id).inserted {
                    all.append(entry)
                }
            }
        }
        return all
    }
}
