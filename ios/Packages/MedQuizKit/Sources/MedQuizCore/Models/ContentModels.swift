import Foundation

public enum CourseID: String, CaseIterable, Codable, Sendable, Identifiable, Hashable {
    case biochem
    case histology
    case immunology
    case anatomy
    case mayuan

    public var id: String { rawValue }
}

public struct ContentFileDigest: Codable, Sendable, Equatable {
    public let sha256: String
    public let gitBlobSha: String
    public let bytes: Int

    public init(sha256: String, gitBlobSha: String, bytes: Int) {
        self.sha256 = sha256
        self.gitBlobSha = gitBlobSha
        self.bytes = bytes
    }
}

public struct ContentSourceConfig: Codable, Sendable, Equatable {
    public let owner: String
    public let repo: String
    public let branch: String
    public let githubApiBaseURL: String
    public let githubRawBaseURL: String
    public let pagesMirrorBaseURL: String

    public init(
        owner: String,
        repo: String,
        branch: String,
        githubApiBaseURL: String,
        githubRawBaseURL: String,
        pagesMirrorBaseURL: String
    ) {
        self.owner = owner
        self.repo = repo
        self.branch = branch
        self.githubApiBaseURL = githubApiBaseURL
        self.githubRawBaseURL = githubRawBaseURL
        self.pagesMirrorBaseURL = pagesMirrorBaseURL
    }
}

public struct CourseIndexEntry: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: CourseID
    public let name: String
    public let shortName: String
    public let bilingual: Bool
    public let syncEndpoint: String
    public let syncNamespace: String
    public let manifestPath: String
    public let shardPattern: String
    public let chapterCount: Int
    public let totalQuestions: Int

    public init(
        id: CourseID,
        name: String,
        shortName: String,
        bilingual: Bool,
        syncEndpoint: String,
        syncNamespace: String,
        manifestPath: String,
        shardPattern: String,
        chapterCount: Int,
        totalQuestions: Int
    ) {
        self.id = id
        self.name = name
        self.shortName = shortName
        self.bilingual = bilingual
        self.syncEndpoint = syncEndpoint
        self.syncNamespace = syncNamespace
        self.manifestPath = manifestPath
        self.shardPattern = shardPattern
        self.chapterCount = chapterCount
        self.totalQuestions = totalQuestions
    }

    public func shardRelativePath(forChapter chapter: Int) -> String {
        let padded = String(format: "%02d", chapter)
        return shardPattern.replacingOccurrences(of: "{num}", with: padded)
    }
}

public struct VocabIndexEntry: Codable, Sendable, Equatable {
    public let manifestPath: String
    public let shardPattern: String
    public let entryCount: Int

    public init(manifestPath: String, shardPattern: String, entryCount: Int) {
        self.manifestPath = manifestPath
        self.shardPattern = shardPattern
        self.entryCount = entryCount
    }

    public func shardRelativePath(forSubject subject: String) -> String {
        shardPattern.replacingOccurrences(of: "{subject}", with: subject)
    }
}

public struct ContentIndex: Codable, Sendable, Equatable {
    public let schemaVersion: Int
    public let gitCommit: String
    public let generatedAt: String
    public let contentHash: String
    public let source: ContentSourceConfig
    public let courses: [CourseIndexEntry]
    public let vocab: VocabIndexEntry
    public var files: [String: ContentFileDigest]
    public var lastPagesVersion: String?
    public var lastGitHubTreeETag: String?

    public init(
        schemaVersion: Int,
        gitCommit: String,
        generatedAt: String,
        contentHash: String,
        source: ContentSourceConfig,
        courses: [CourseIndexEntry],
        vocab: VocabIndexEntry,
        files: [String: ContentFileDigest],
        lastPagesVersion: String? = nil,
        lastGitHubTreeETag: String? = nil
    ) {
        self.schemaVersion = schemaVersion
        self.gitCommit = gitCommit
        self.generatedAt = generatedAt
        self.contentHash = contentHash
        self.source = source
        self.courses = courses
        self.vocab = vocab
        self.files = files
        self.lastPagesVersion = lastPagesVersion
        self.lastGitHubTreeETag = lastGitHubTreeETag
    }
}

public struct CourseMeta: Codable, Sendable, Equatable {
    public let title: String
    public let subtitle: String?
    public let editor: String?
    public let totalChapters: Int
    public let totalQuestions: Int
    public let counts: [String: Int]?
}

public struct ChapterInfo: Codable, Sendable, Equatable, Identifiable {
    public var id: Int { chapter }
    public let chapter: Int
    public let part: Int?
    public let partTitle: String?
    public let title: String
    public let counts: [String: Int]?
    public let subtopics: [String]?
}

public struct CourseManifest: Codable, Sendable, Equatable {
    public let meta: CourseMeta
    public let chapters: [ChapterInfo]
    public let shardPattern: String?
}

public struct Question: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let chapter: Int
    public let type: String
    public let subType: String?
    public let num: Int?
    public let stem: String
    public let stemEn: String?
    public let options: [String: String]?
    public let optionsEn: [String: String]?
    public let answer: String?
    public let answerEn: String?
    public let explanation: String?
    public let explanationEn: String?
    public let groupId: String?
    public let groupPrompt: String?
    public let subtopic: String?
    public let page: Int?
    public let answerRecovered: Bool?
    public let images: [String]?

    public var sortedOptionKeys: [String] {
        guard let options else { return [] }
        return options.keys.sorted()
    }

    public init(
        id: String,
        chapter: Int,
        type: String,
        subType: String? = nil,
        num: Int? = nil,
        stem: String,
        stemEn: String? = nil,
        options: [String: String]? = nil,
        optionsEn: [String: String]? = nil,
        answer: String? = nil,
        answerEn: String? = nil,
        explanation: String? = nil,
        explanationEn: String? = nil,
        groupId: String? = nil,
        groupPrompt: String? = nil,
        subtopic: String? = nil,
        page: Int? = nil,
        answerRecovered: Bool? = nil,
        images: [String]? = nil
    ) {
        self.id = id
        self.chapter = chapter
        self.type = type
        self.subType = subType
        self.num = num
        self.stem = stem
        self.stemEn = stemEn
        self.options = options
        self.optionsEn = optionsEn
        self.answer = answer
        self.answerEn = answerEn
        self.explanation = explanation
        self.explanationEn = explanationEn
        self.groupId = groupId
        self.groupPrompt = groupPrompt
        self.subtopic = subtopic
        self.page = page
        self.answerRecovered = answerRecovered
        self.images = images
    }
}

public struct VocabMeta: Codable, Sendable, Equatable {
    public let sourceRepo: String?
    public let sourceRef: String?
    public let sourceFile: String?
    public let sourceCommit: String?
    public let entryCount: Int?
    public let countsBySubject: [String: Int]?
    public let countsByTier: [String: Int]?
}

public struct VocabManifest: Codable, Sendable, Equatable {
    public let meta: VocabMeta?
    public let subjects: [String: String]
    public let langs: [String: String]?
    public let entryCount: Int
    public let countsByTier: [String: Int]?
    public let countsBySubject: [String: Int]
    public let topicsBySubject: [String: [String]]?
    public let shardPattern: String?
}

public struct VocabEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let w: String
    public let en: String?
    public let zh: String?
    public let t: String?
    public let pos: String?
    public let ipa: String?
    public let diff: Int?
    public let tags: [String]?
    public let subj: String?
    public let tier: String?
    public let remark: String?
}
