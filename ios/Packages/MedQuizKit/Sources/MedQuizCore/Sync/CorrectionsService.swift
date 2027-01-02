import Foundation

public enum CorrectionReason: String, CaseIterable, Codable, Sendable, Identifiable {
    case quality
    case scope

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .quality: "题目/答案有误"
        case .scope: "超纲/不考"
        }
    }
}

/// Resilient decoder for SQLite/D1 flags that arrive as either `0`/`1` integers or JSON booleans.
@propertyWrapper
public struct FlexBool: Codable, Sendable, Equatable {
    public var wrappedValue: Bool

    public init(wrappedValue: Bool) {
        self.wrappedValue = wrappedValue
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let b = try? container.decode(Bool.self) {
            wrappedValue = b
        } else if let i = try? container.decode(Int.self) {
            wrappedValue = i != 0
        } else if let d = try? container.decode(Double.self) {
            wrappedValue = d != 0
        } else if container.decodeNil() {
            wrappedValue = false
        } else {
            wrappedValue = false
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

public struct CorrectionItem: Codable, Sendable, Equatable, Identifiable {
    public var id: String { "\(course ?? "default")::\(question)" }
    public let course: String?
    public let question: String
    public let chapter: Int
    public let votes: Int
    @FlexBool public var resolved: Bool
    @FlexBool public var voted: Bool
    @FlexBool public var quality: Bool
    @FlexBool public var scope: Bool
    public let commentCount: Int?
    public let createdAt: Double?
    public let lastActivityAt: Double?

    public init(
        course: String? = nil,
        question: String,
        chapter: Int,
        votes: Int,
        resolved: Bool,
        voted: Bool,
        quality: Bool,
        scope: Bool,
        commentCount: Int? = nil,
        createdAt: Double? = nil,
        lastActivityAt: Double? = nil
    ) {
        self.course = course
        self.question = question
        self.chapter = chapter
        self.votes = votes
        self._resolved = FlexBool(wrappedValue: resolved)
        self._voted = FlexBool(wrappedValue: voted)
        self._quality = FlexBool(wrappedValue: quality)
        self._scope = FlexBool(wrappedValue: scope)
        self.commentCount = commentCount
        self.createdAt = createdAt
        self.lastActivityAt = lastActivityAt
    }

    public var courseID: CourseID? {
        course.flatMap(CourseID.init(rawValue:))
    }
}

public struct CorrectionBoardSummary: Codable, Sendable, Equatable, Identifiable {
    public var id: String { course }
    public let course: String
    public let threads: Int
    public let resolvedThreads: Int
    public let comments: Int
    public let lastActivityAt: Double?
}

public struct CourseCorrectionsResponse: Codable, Sendable, Equatable {
    public let threshold: Int?
    public let items: [CorrectionItem]
}

public struct ForumFeedResponse: Codable, Sendable, Equatable {
    public let threshold: Int?
    public let boards: [CorrectionBoardSummary]
    public let items: [CorrectionItem]
}

public struct CorrectionComment: Codable, Sendable, Equatable, Identifiable {
    public let id: Int
    public let content: String
    public let createdAt: Double
    @FlexBool public var mine: Bool
    @FlexBool public var canDelete: Bool

    public init(id: Int, content: String, createdAt: Double, mine: Bool, canDelete: Bool) {
        self.id = id
        self.content = content
        self.createdAt = createdAt
        self._mine = FlexBool(wrappedValue: mine)
        self._canDelete = FlexBool(wrappedValue: canDelete)
    }
}

public struct CorrectionCommentsResponse: Codable, Sendable, Equatable {
    public let comments: [CorrectionComment]
    public let more: Bool
}

public struct CorrectionsServiceError: Error, LocalizedError, Sendable, Equatable {
    public let message: String
    public let statusCode: Int?

    public init(message: String, statusCode: Int? = nil) {
        self.message = message
        self.statusCode = statusCode
    }

    public var errorDescription: String? { message }
}

private struct CorrectionsErrorPayload: Decodable {
    let error: String?
}

private struct FeedbackPostPayload: Encodable {
    let chapter: Int
    let question: String
    let reason: String
}

private struct CommentPostPayload: Encodable {
    let action = "comment"
    let question: String
    let content: String
}

private struct CommentDeletePayload: Encodable {
    let action = "delete_comment"
    let question: String
    let id: Int
}

/// Native client for `/api/corrections` (community question feedback, votes, and forum threads).
public actor CorrectionsService {
    public let baseURL: String
    private let transport: HTTPTransport
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(
        baseURL: String = "https://biochem-quiz-alo.pages.dev",
        transport: HTTPTransport = URLSessionHTTPTransport()
    ) {
        self.baseURL = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self.transport = transport
    }

    public func fetchCourseCorrections(
        course: CourseID,
        passphrase: String? = nil
    ) async throws -> CourseCorrectionsResponse {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        components?.queryItems = [URLQueryItem(name: "course", value: course.rawValue)]
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "纠错服务地址无效")
        }
        return try await sendJSON(url: url, method: "GET", body: nil, passphrase: passphrase)
    }

    public func fetchForumFeed(
        course: CourseID? = nil,
        passphrase: String? = nil
    ) async throws -> ForumFeedResponse {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        var items = [URLQueryItem(name: "view", value: "forum")]
        if let course {
            items.append(URLQueryItem(name: "course", value: course.rawValue))
        } else {
            items.append(URLQueryItem(name: "course", value: "all"))
        }
        components?.queryItems = items
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "纠错论坛地址无效")
        }
        return try await sendJSON(url: url, method: "GET", body: nil, passphrase: passphrase)
    }

    public func submitFeedback(
        course: CourseID,
        chapter: Int,
        questionID: String,
        reason: CorrectionReason,
        passphrase: String
    ) async throws -> CourseCorrectionsResponse {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        components?.queryItems = [URLQueryItem(name: "course", value: course.rawValue)]
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "反馈地址无效")
        }
        let body = try encoder.encode(FeedbackPostPayload(chapter: chapter, question: questionID, reason: reason.rawValue))
        return try await sendJSON(url: url, method: "POST", body: body, passphrase: passphrase)
    }

    public func fetchComments(
        course: CourseID,
        questionID: String,
        passphrase: String? = nil,
        before: Int? = nil
    ) async throws -> CorrectionCommentsResponse {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        var items = [
            URLQueryItem(name: "course", value: course.rawValue),
            URLQueryItem(name: "thread", value: questionID),
        ]
        if let before {
            items.append(URLQueryItem(name: "before", value: String(before)))
        }
        components?.queryItems = items
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "评论地址无效")
        }
        return try await sendJSON(url: url, method: "GET", body: nil, passphrase: passphrase)
    }

    public func postComment(
        course: CourseID,
        questionID: String,
        content: String,
        passphrase: String
    ) async throws {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        components?.queryItems = [URLQueryItem(name: "course", value: course.rawValue)]
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "评论地址无效")
        }
        let body = try encoder.encode(CommentPostPayload(question: questionID, content: content))
        try await sendVoid(url: url, body: body, passphrase: passphrase)
    }

    public func deleteComment(
        course: CourseID,
        questionID: String,
        commentID: Int,
        passphrase: String
    ) async throws {
        var components = URLComponents(string: "\(baseURL)/api/corrections")
        components?.queryItems = [URLQueryItem(name: "course", value: course.rawValue)]
        guard let url = components?.url else {
            throw CorrectionsServiceError(message: "删除评论地址无效")
        }
        let body = try encoder.encode(CommentDeletePayload(question: questionID, id: commentID))
        try await sendVoid(url: url, body: body, passphrase: passphrase)
    }

    private func sendJSON<T: Decodable>(
        url: URL,
        method: String,
        body: Data?,
        passphrase: String?
    ) async throws -> T {
        let data = try await execute(url: url, method: method, body: body, passphrase: passphrase)
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            throw CorrectionsServiceError(message: "响应解析失败：\(error.localizedDescription)")
        }
    }

    private func sendVoid(url: URL, body: Data, passphrase: String) async throws {
        _ = try await execute(url: url, method: "POST", body: body, passphrase: passphrase)
    }

    private func execute(
        url: URL,
        method: String,
        body: Data?,
        passphrase: String?
    ) async throws -> Data {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 15
        req.cachePolicy = .reloadIgnoringLocalCacheData
        if let raw = passphrase {
            let clean = PassphraseHelpers.normalized(raw)
            if !clean.isEmpty {
                req.setValue(clean, forHTTPHeaderField: "X-Sync-Key")
            }
        }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = body
        }
        let (data, resp) = try await transport.send(req)
        guard (200...299).contains(resp.statusCode) else {
            let errPayload = try? decoder.decode(CorrectionsErrorPayload.self, from: data)
            throw CorrectionsServiceError(
                message: errPayload?.error ?? "纠错请求失败（HTTP \(resp.statusCode)）",
                statusCode: resp.statusCode
            )
        }
        return data
    }
}
