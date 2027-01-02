import Foundation
@testable import MedQuizCore
import Testing

private actor MockHTTPTransport: HTTPTransport {
    struct Call: Sendable {
        let url: String
        let ifNoneMatch: String?
    }

    private var calls: [Call] = []
    private let handler: @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)

    init(handler: @escaping @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)) {
        self.handler = handler
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        calls.append(Call(
            url: request.url?.absoluteString ?? "",
            ifNoneMatch: request.value(forHTTPHeaderField: "If-None-Match")
        ))
        return try handler(request)
    }

    func recordedURLs() -> [String] {
        calls.map(\.url)
    }
}

private func httpResponse(url: URL, status: Int, headers: [String: String] = [:]) -> HTTPURLResponse {
    HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
}

@Suite("GitHubContentUpdater")
struct GitHubContentUpdaterTests {
    private func makeFixtureEnv(tmpDir: URL) throws -> (bundleDir: URL, overlayDir: URL, shardData: Data) {
        let bundleDir = tmpDir.appendingPathComponent("bundle", isDirectory: true)
        let overlayDir = tmpDir.appendingPathComponent("overlay/active", isDirectory: true)
        try FileManager.default.createDirectory(at: bundleDir.appendingPathComponent("data/shards"), withIntermediateDirectories: true)

        let shardData = Data(#"[{"id":"ch01-a1-001","chapter":1,"type":"mcq","stem":"旧题干","options":{"A":"1"},"answer":"A"}]"#.utf8)
        let shardRel = "data/shards/ch01.json"
        try shardData.write(to: bundleDir.appendingPathComponent(shardRel))

        let index = ContentIndex(
            schemaVersion: 1,
            gitCommit: "1111111111111111",
            generatedAt: "2027-01-01T00:00:00Z",
            contentHash: "initial",
            source: ContentSourceConfig(
                owner: "Wintlin776",
                repo: "biochem-quiz",
                branch: "main",
                githubApiBaseURL: "https://api.github.test",
                githubRawBaseURL: "https://raw.github.test/main",
                pagesMirrorBaseURL: "https://pages.test"
            ),
            courses: [
                CourseIndexEntry(
                    id: .biochem,
                    name: "生化与分子生物学",
                    shortName: "生化",
                    bilingual: true,
                    syncEndpoint: "/api/sync",
                    syncNamespace: "sync",
                    manifestPath: "data/manifest.json",
                    shardPattern: "data/shards/ch{num}.json",
                    chapterCount: 1,
                    totalQuestions: 1
                ),
            ],
            vocab: VocabIndexEntry(
                manifestPath: "vocab/data/manifest.json",
                shardPattern: "vocab/data/shards/{subject}.json",
                entryCount: 0
            ),
            files: [
                shardRel: ContentFileDigest(
                    sha256: GitHubContentUpdater.computeSHA256Hex(shardData),
                    gitBlobSha: GitHubContentUpdater.computeGitBlobSHAHex(shardData),
                    bytes: shardData.count
                ),
            ]
        )
        let indexData = try JSONEncoder().encode(index)
        try indexData.write(to: bundleDir.appendingPathComponent("content-index.json"))
        return (bundleDir, overlayDir, shardData)
    }

    @Test("Handles 304 ETag up-to-date response without downloading shards")
    func handles304NotModified() async throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let (bundleDir, overlayDir, _) = try makeFixtureEnv(tmpDir: tmp)

        let transport = MockHTTPTransport { req in
            (Data(), httpResponse(url: req.url!, status: 304))
        }
        let repo = ContentRepository(bundleRootURL: bundleDir, overlayRootURL: overlayDir)
        let updater = GitHubContentUpdater(repository: repo, overlayRootURL: overlayDir, transport: transport)
        let result = await updater.checkForUpdates()
        #expect(result == .upToDate(version: "1111111", channel: "GitHub"))
        #expect(await transport.recordedURLs().count == 1)
    }

    @Test("Downloads only changed shard from GitHub tree and atomically swaps overlay")
    func incrementalGitHubUpdate() async throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let (bundleDir, overlayDir, _) = try makeFixtureEnv(tmpDir: tmp)

        let updatedShard = Data(#"[{"id":"ch01-a1-001","chapter":1,"type":"mcq","stem":"新题干","options":{"A":"1"},"answer":"A"}]"#.utf8)
        let updatedSha = GitHubContentUpdater.computeGitBlobSHAHex(updatedShard)
        let treeJSON = """
        {"sha":"abcdef1234567890","truncated":false,"tree":[
          {"path":"README.md","type":"blob","sha":"ignore"},
          {"path":"data/shards/ch01.json","type":"blob","sha":"\(updatedSha)"}
        ]}
        """

        let transport = MockHTTPTransport { req in
            let url = req.url!.absoluteString
            if url.contains("/git/trees/") {
                return (Data(treeJSON.utf8), httpResponse(url: req.url!, status: 200, headers: ["ETag": "\"v2\""]))
            }
            if url.hasPrefix("https://pages.test/data/shards/ch01.json") {
                return (updatedShard, httpResponse(url: req.url!, status: 200))
            }
            return (Data(), httpResponse(url: req.url!, status: 404))
        }
        let repo = ContentRepository(bundleRootURL: bundleDir, overlayRootURL: overlayDir)
        let updater = GitHubContentUpdater(repository: repo, overlayRootURL: overlayDir, transport: transport)
        let result = await updater.checkForUpdates(preference: .mirrorFirst)
        #expect(result == .updated(changedFilesCount: 1, version: "abcdef1", channel: "GitHub"))

        let qs = try repo.loadQuestions(courseID: .biochem, chapter: 1)
        #expect(qs.first?.stem == "新题干")
        let nextIndex = try repo.loadContentIndex()
        #expect(nextIndex.gitCommit == "abcdef1234567890")
        #expect(nextIndex.lastGitHubTreeETag == "\"v2\"")
    }

    @Test("Rejects corrupted JSON without overwriting active content")
    func rejectsCorruptedDownload() async throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let (bundleDir, overlayDir, _) = try makeFixtureEnv(tmpDir: tmp)

        let badData = Data("not-valid-json".utf8)
        let badSha = GitHubContentUpdater.computeGitBlobSHAHex(badData)
        let treeJSON = """
        {"sha":"badcommit","truncated":false,"tree":[
          {"path":"data/shards/ch01.json","type":"blob","sha":"\(badSha)"}
        ]}
        """
        let transport = MockHTTPTransport { req in
            if req.url!.absoluteString.contains("/git/trees/") {
                return (Data(treeJSON.utf8), httpResponse(url: req.url!, status: 200))
            }
            return (badData, httpResponse(url: req.url!, status: 200))
        }
        let repo = ContentRepository(bundleRootURL: bundleDir, overlayRootURL: overlayDir)
        let updater = GitHubContentUpdater(repository: repo, overlayRootURL: overlayDir, transport: transport)
        let result = await updater.checkForUpdates()
        guard case .failed = result else {
            Issue.record("Expected failure on malformed shard")
            return
        }
        let qs = try repo.loadQuestions(courseID: .biochem, chapter: 1)
        #expect(qs.first?.stem == "旧题干")
    }

    @Test("Falls back to Cloudflare Pages mirror on GitHub 403 rate limit")
    func fallsBackToPagesMirrorOn403() async throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let (bundleDir, overlayDir, _) = try makeFixtureEnv(tmpDir: tmp)

        let updatedShard = Data(#"[{"id":"ch01-a1-001","chapter":1,"type":"mcq","stem":"镜像题干","options":{"A":"1"},"answer":"A"}]"#.utf8)
        let transport = MockHTTPTransport { req in
            let url = req.url!.absoluteString
            if url.contains("/git/trees/") {
                return (Data(), httpResponse(url: req.url!, status: 403))
            }
            if url.hasSuffix("/assets/version.json") {
                return (Data(#"{"version":"feedbeef12345678"}"#.utf8), httpResponse(url: req.url!, status: 200))
            }
            if url.hasSuffix("/data/shards/ch01.json") {
                return (updatedShard, httpResponse(url: req.url!, status: 200))
            }
            return (Data(), httpResponse(url: req.url!, status: 404))
        }
        let repo = ContentRepository(bundleRootURL: bundleDir, overlayRootURL: overlayDir)
        let updater = GitHubContentUpdater(repository: repo, overlayRootURL: overlayDir, transport: transport)
        let result = await updater.checkForUpdates()
        #expect(result == .updated(changedFilesCount: 1, version: "feedbeef", channel: "Pages"))
        let qs = try repo.loadQuestions(courseID: .biochem, chapter: 1)
        #expect(qs.first?.stem == "镜像题干")
    }
}
