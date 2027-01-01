import Foundation
@testable import MedQuizCore
import Testing

private actor SyncMockTransport: HTTPTransport {
    struct RecordedRequest: Sendable {
        let method: String
        let url: String
        let syncKey: String?
        let origin: String?
        let body: Data?
    }

    private var recorded: [RecordedRequest] = []
    private let handler: @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)

    init(handler: @escaping @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)) {
        self.handler = handler
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        recorded.append(RecordedRequest(
            method: request.httpMethod ?? "GET",
            url: request.url?.absoluteString ?? "",
            syncKey: request.value(forHTTPHeaderField: "X-Sync-Key"),
            origin: request.value(forHTTPHeaderField: "Origin"),
            body: request.httpBody
        ))
        return try handler(request)
    }

    func requests() -> [RecordedRequest] {
        recorded
    }
}

private func syncHTTP(_ url: URL, status: Int) -> HTTPURLResponse {
    HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
}

@Suite("CloudSyncService & PassphraseHelpers")
struct CloudSyncServiceTests {
    private let courses: [CourseIndexEntry] = [
        CourseIndexEntry(id: .biochem, name: "生化与分子生物学", shortName: "生化", bilingual: true, syncEndpoint: "/api/sync", syncNamespace: "sync", manifestPath: "data/manifest.json", shardPattern: "data/shards/ch{num}.json", chapterCount: 27, totalQuestions: 2174),
        CourseIndexEntry(id: .histology, name: "组织学与胚胎学", shortName: "组胚", bilingual: true, syncEndpoint: "/histology/api/sync", syncNamespace: "histology", manifestPath: "histology/data/manifest.json", shardPattern: "histology/data/shards/ch{num}.json", chapterCount: 28, totalQuestions: 1012),
    ]

    @Test("Masks and generates readable passphrases matching accounts.js")
    func passphraseHelpers() {
        #expect(PassphraseHelpers.mask("med-abcd-efgh-jk23") == "me****23")
        #expect(PassphraseHelpers.mask("123456") == "****56")
        #expect(PassphraseHelpers.isValidLength("12345") == false)
        #expect(PassphraseHelpers.isValidLength("123456") == true)
        let generated = PassphraseHelpers.generateReadable()
        #expect(generated.hasPrefix("med-"))
        #expect(generated.count == 18)
    }

    @Test("Verifies passphrase across courses without Origin header and surfaces pending error")
    func verifyPassphraseFlow() async {
        let transport = SyncMockTransport { req in
            let body = Data(#"{"backend":"d1","ok":true,"exists":true,"rev":50,"recordCount":12}"#.utf8)
            return (body, syncHTTP(req.url!, status: 200))
        }
        let service = CloudSyncService(baseURL: "https://sync.test", transport: transport)
        let result = await service.verifyPassphrase("med-abcd-efgh-jk23", courses: courses)
        guard case .verified(let summaries) = result else {
            Issue.record("Expected verified result")
            return
        }
        #expect(summaries.count == 2)
        #expect(summaries[0].recordCount == 12)
        for req in await transport.requests() {
            #expect(req.syncKey == "med-abcd-efgh-jk23")
            #expect(req.origin == nil)
            #expect(req.url.contains("summary=1"))
        }

        let pendingTransport = SyncMockTransport { req in
            let body = Data(#"{"error":"等待管理员批准","code":"passphrase_pending"}"#.utf8)
            return (body, syncHTTP(req.url!, status: 403))
        }
        let pendingSvc = CloudSyncService(baseURL: "https://sync.test", transport: pendingTransport)
        let pendingResult = await pendingSvc.verifyPassphrase("med-abcd-efgh-jk23", courses: courses)
        guard case .failed(let message, let code) = pendingResult else {
            Issue.record("Expected pending failure")
            return
        }
        #expect(code == "passphrase_pending")
        #expect(message.contains("批准"))
    }

    @Test("Submits passphrase application and surfaces rate_limited / pending_full")
    func applyPassphraseFlow() async {
        let okTransport = SyncMockTransport { req in
            let body = Data(#"{"ok":true,"status":"pending","keyHint":"me****23","message":"申请已提交"}"#.utf8)
            return (body, syncHTTP(req.url!, status: 201))
        }
        let okSvc = CloudSyncService(baseURL: "https://sync.test", transport: okTransport)
        let okRes = await okSvc.applyPassphrase(label: "测试同学", passphrase: "med-abcd-efgh-jk23")
        #expect(okRes == .submitted(message: "申请已提交", keyHint: "me****23"))

        let limitTransport = SyncMockTransport { req in
            let body = Data(#"{"error":"申请过于频繁","code":"rate_limited"}"#.utf8)
            return (body, syncHTTP(req.url!, status: 429))
        }
        let limitSvc = CloudSyncService(baseURL: "https://sync.test", transport: limitTransport)
        let limitRes = await limitSvc.applyPassphrase(label: "测试同学", passphrase: "med-abcd-efgh-jk23")
        #expect(limitRes == .failed(message: "申请过于频繁", code: "rate_limited"))
    }

    @Test("Pulls initial D1 snapshot, pushes only dirty edits, and handles server reset")
    func pullPushAndReset() async throws {
        let db = try StudyDatabase(inMemory: true)

        // 1. Initial pull (since=0) merges remote record with extraFields + tag tombstone
        let pullJSON = """
        {
          "backend":"d1","ok":true,"exists":true,"rev":100,"epoch":10,"reset":false,
          "data":{
            "version":1,"updatedAt":100,"prefsUpdatedAt":50,"sessionUpdatedAt":50,
            "records":{
              "ch01-a1-001":{
                "status":"mastered","attempts":1,"wrongCount":0,"updatedAt":100,
                "tags":["高频"],"tagMeta":{"高频":{"active":true,"ts":100},"已删":{"active":false,"ts":100}},
                "webFutureField":"preserved"
              }
            },
            "prefs":{},"lastSession":{},"examHistory":[]
          }
        }
        """
        let pullTransport = SyncMockTransport { req in
            (Data(pullJSON.utf8), syncHTTP(req.url!, status: 200))
        }
        let pullSvc = CloudSyncService(baseURL: "https://sync.test", transport: pullTransport)
        let pullRes = await pullSvc.syncCourse(courses[0], passphrase: "med-abcd-efgh-jk23", database: db)
        #expect(pullRes == .synced(course: .biochem, rev: 100, recordCount: 1, pushedCount: 0, pulledCount: 1))

        let localAfterPull = try await db.loadRecords(course: .biochem)
        #expect(localAfterPull["ch01-a1-001"]?.extraFields["webFutureField"] == .string("preserved"))
        #expect(localAfterPull["ch01-a1-001"]?.tagMeta["已删"]?.active == false)

        // 2. Local edit marks only ch01-a1-002 dirty; incremental PUT sends ONLY ch01-a1-002
        let edited = StudyRecord(status: "wrong", attempts: 1, wrongCount: 1, updatedAt: 200)
        try await db.saveRecord(course: .biochem, qid: "ch01-a1-002", record: edited, markDirty: true)

        let pushTransport = SyncMockTransport { req in
            let body = Data(#"{"backend":"d1","ok":true,"exists":true,"rev":200,"epoch":10,"reset":false,"data":null}"#.utf8)
            return (body, syncHTTP(req.url!, status: 200))
        }
        let pushSvc = CloudSyncService(baseURL: "https://sync.test", transport: pushTransport)
        let pushRes = await pushSvc.syncCourse(courses[0], passphrase: "med-abcd-efgh-jk23", database: db)
        #expect(pushRes == .synced(course: .biochem, rev: 200, recordCount: 2, pushedCount: 1, pulledCount: 0))

        let sentReq = try #require(await pushTransport.requests().first)
        #expect(sentReq.method == "PUT")
        #expect(sentReq.url.contains("since=100"))
        let sentBody = try JSONDecoder().decode([String: MemorySnapshot].self, from: try #require(sentReq.body))
        #expect(Set(sentBody["data"]?.records.keys ?? [:].keys) == ["ch01-a1-002"])
        let afterPushState = try await db.loadCourseSyncState(course: .biochem)
        #expect(afterPushState.dirtyRecordIDs.isEmpty)
        #expect(afterPushState.syncRev == 200)

        // 3. Server reset replaces stale local records with remote snapshot
        let resetJSON = """
        {
          "backend":"d1","ok":true,"exists":true,"rev":300,"epoch":300,"reset":true,
          "data":{
            "version":1,"updatedAt":300,"prefsUpdatedAt":300,"sessionUpdatedAt":300,
            "records":{
              "ch02-a1-009":{"status":"mastered","attempts":1,"wrongCount":0,"updatedAt":300}
            },
            "prefs":{},"lastSession":{},"examHistory":[]
          }
        }
        """
        let resetTransport = SyncMockTransport { req in
            (Data(resetJSON.utf8), syncHTTP(req.url!, status: 200))
        }
        let resetSvc = CloudSyncService(baseURL: "https://sync.test", transport: resetTransport)
        _ = await resetSvc.syncCourse(courses[0], passphrase: "med-abcd-efgh-jk23", database: db)
        let afterReset = try await db.loadRecords(course: .biochem)
        #expect(Set(afterReset.keys) == ["ch02-a1-009"])
    }
}
