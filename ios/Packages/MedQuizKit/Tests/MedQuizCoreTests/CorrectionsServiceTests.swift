import Foundation
import Testing
@testable import MedQuizCore

private final class MockCorrectionsTransport: HTTPTransport, @unchecked Sendable {
    var statusCode: Int
    var responseBody: String
    var lastRequest: URLRequest?

    init(statusCode: Int = 200, responseBody: String) {
        self.statusCode = statusCode
        self.responseBody = responseBody
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lastRequest = request
        let http = HTTPURLResponse(
            url: request.url!,
            statusCode: statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (Data(responseBody.utf8), http)
    }
}

@Suite("CorrectionsService")
struct CorrectionsServiceTests {
    @Test("Decodes D1 0/1 booleans in forum feed and comments cleanly")
    func forumFeedAndComments() async throws {
        let feedJSON = """
        {
          "threshold": 3,
          "boards": [
            { "course": "biochem", "threads": 2, "resolvedThreads": 1, "comments": 4, "lastActivityAt": 1700000000000 }
          ],
          "items": [
            {
              "course": "biochem",
              "question": "ch01-a1-001",
              "chapter": 1,
              "votes": 2,
              "resolved": 0,
              "voted": 1,
              "quality": 1,
              "scope": 0,
              "commentCount": 3,
              "createdAt": 1700000000000,
              "lastActivityAt": 1700000001000
            }
          ]
        }
        """
        let transport = MockCorrectionsTransport(responseBody: feedJSON)
        let svc = CorrectionsService(baseURL: "https://example.invalid", transport: transport)
        let feed = try await svc.fetchForumFeed(course: nil, passphrase: "valid-passphrase-123")
        #expect(feed.threshold == 3)
        #expect(feed.boards.count == 1)
        #expect(feed.items.count == 1)
        #expect(feed.items[0].resolved == false)
        #expect(feed.items[0].voted == true)
        #expect(feed.items[0].quality == true)
        #expect(feed.items[0].scope == false)
        #expect(transport.lastRequest?.value(forHTTPHeaderField: "Origin") == nil)

        let commentsJSON = """
        {
          "comments": [
            { "id": 9, "content": "教材第 12 页", "createdAt": 1700000001000, "mine": 1, "canDelete": 1 }
          ],
          "more": false
        }
        """
        let commentSvc = CorrectionsService(
            baseURL: "https://example.invalid",
            transport: MockCorrectionsTransport(responseBody: commentsJSON)
        )
        let comments = try await commentSvc.fetchComments(course: .biochem, questionID: "ch01-a1-001")
        #expect(comments.comments.count == 1)
        #expect(comments.comments[0].mine == true)
        #expect(comments.comments[0].canDelete == true)
        #expect(comments.more == false)
    }

    @Test("Surfaces HTTP 401/429 server error messages cleanly")
    func errorHandling() async throws {
        let transport = MockCorrectionsTransport(statusCode: 429, responseBody: #"{"error":"评论过于频繁，请稍后再试"}"#)
        let svc = CorrectionsService(baseURL: "https://example.invalid", transport: transport)
        var caught: CorrectionsServiceError?
        do {
            try await svc.postComment(course: .biochem, questionID: "q1", content: "hi", passphrase: "valid-passphrase-123")
        } catch let err as CorrectionsServiceError {
            caught = err
        }
        #expect(caught?.statusCode == 429)
        #expect(caught?.message == "评论过于频繁，请稍后再试")
    }
}
