import Foundation

public enum AIModelOption: String, CaseIterable, Codable, Sendable, Identifiable {
    case geminiHelium = "gemini-helium"
    case gemini4Hydrogen = "gemini-4-hydrogen"
    case flashLite = "gemini-3.5-flash-lite"
    case gemini4Neon = "gemini-4-neon"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .geminiHelium: "Gemini Helium（推荐）"
        case .gemini4Hydrogen: "Gemini 4 Hydrogen"
        case .flashLite: "Flash-Lite（最快）"
        case .gemini4Neon: "Gemini 4 Neon（深度）"
        }
    }

    public var shortLabel: String {
        switch self {
        case .geminiHelium: "Helium"
        case .gemini4Hydrogen: "Hydrogen"
        case .flashLite: "Flash-Lite"
        case .gemini4Neon: "Neon"
        }
    }
}

public struct AIImageAttachment: Codable, Sendable, Equatable {
    public let mimeType: String
    public let data: String

    public init(mimeType: String, data: String) {
        self.mimeType = mimeType
        self.data = data
    }
}

public struct AIQuestionContext: Encodable, Sendable, Equatable {
    public let courseLabel: String
    public let chapter: Int
    public let chapterTitle: String?
    public let subType: String?
    public let type: String
    public let num: Int?
    public let groupPrompt: String?
    public let stem: String
    public let stemEn: String?
    public let options: [String: String]?
    public let optionsEn: [String: String]?
    public let userChoice: String?
    public let note: String?
    public let answer: String?
    public let answerEn: String?
    public let explanation: String?
    public let assetImages: [String]?

    public init(
        courseLabel: String,
        chapter: Int,
        chapterTitle: String? = nil,
        subType: String? = nil,
        type: String,
        num: Int? = nil,
        groupPrompt: String? = nil,
        stem: String,
        stemEn: String? = nil,
        options: [String: String]? = nil,
        optionsEn: [String: String]? = nil,
        userChoice: String? = nil,
        note: String? = nil,
        answer: String? = nil,
        answerEn: String? = nil,
        explanation: String? = nil,
        assetImages: [String]? = nil
    ) {
        self.courseLabel = courseLabel
        self.chapter = chapter
        self.chapterTitle = chapterTitle
        self.subType = subType
        self.type = type
        self.num = num
        self.groupPrompt = groupPrompt
        self.stem = stem
        self.stemEn = stemEn
        self.options = options
        self.optionsEn = optionsEn
        self.userChoice = userChoice
        self.note = note
        self.answer = answer
        self.answerEn = answerEn
        self.explanation = explanation
        self.assetImages = assetImages
    }

    public static func make(
        course: CourseIndexEntry,
        question: Question,
        chapterTitle: String?,
        record: StudyRecord,
        spoilerFree: Bool
    ) -> AIQuestionContext {
        let convertedOptions = question.options?.mapValues { QuestionHTMLParser.readableMarkdown(from: $0) }
        let convertedOptionsEn = question.optionsEn?.mapValues { QuestionHTMLParser.readableMarkdown(from: $0) }
        let cleanImages: [String]? = question.images.map { paths in
            paths.map { raw in
                let trimmed = raw.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                if course.id == .biochem || trimmed.hasPrefix("\(course.id.rawValue)/") {
                    return trimmed
                }
                return "\(course.id.rawValue)/\(trimmed)"
            }
        }
        return AIQuestionContext(
            courseLabel: course.name,
            chapter: question.chapter,
            chapterTitle: chapterTitle,
            subType: question.subType,
            type: question.type,
            num: question.num,
            groupPrompt: question.groupPrompt.map { QuestionHTMLParser.readableMarkdown(from: $0) },
            stem: QuestionHTMLParser.readableMarkdown(from: question.stem),
            stemEn: question.stemEn.map { QuestionHTMLParser.readableMarkdown(from: $0) },
            options: convertedOptions,
            optionsEn: convertedOptionsEn,
            userChoice: spoilerFree ? nil : record.userChoice?.stringValue,
            note: record.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : record.note,
            answer: spoilerFree ? nil : question.answer.map { QuestionHTMLParser.readableMarkdown(from: $0) },
            answerEn: spoilerFree ? nil : question.answerEn.map { QuestionHTMLParser.readableMarkdown(from: $0) },
            explanation: spoilerFree ? nil : question.explanation.map { QuestionHTMLParser.readableMarkdown(from: $0) },
            assetImages: cleanImages
        )
    }
}

public enum AIStreamEvent: Sendable, Equatable {
    case meta(interactionId: String, model: String, attachedImages: Int)
    case delta(String)
    case done(interactionId: String, status: String, truncated: Bool, totalTokens: Int?)
    case error(String)
}

public struct AITutorServiceError: Error, LocalizedError, Sendable, Equatable {
    public let message: String
    public let statusCode: Int?
    public let code: String?

    public init(message: String, statusCode: Int? = nil, code: String? = nil) {
        self.message = message
        self.statusCode = statusCode
        self.code = code
    }

    public var errorDescription: String? { message }
}

/// Incremental Server-Sent Events parser safe for arbitrary TCP chunk boundaries.
public struct SSEParser: Sendable {
    private var buffer = ""

    public init() {}

    public mutating func consume(_ text: String) -> [AIStreamEvent] {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        buffer.append(normalized)

        var events: [AIStreamEvent] = []
        while let range = buffer.range(of: "\n\n") {
            let block = String(buffer[..<range.lowerBound])
            buffer.removeSubrange(buffer.startIndex..<range.upperBound)
            if let ev = Self.parseBlock(block) {
                events.append(ev)
            }
        }
        return events
    }

    public mutating func finish() -> [AIStreamEvent] {
        let trimmed = buffer.trimmingCharacters(in: .whitespacesAndNewlines)
        buffer = ""
        guard !trimmed.isEmpty, let ev = Self.parseBlock(trimmed) else {
            return []
        }
        return [ev]
    }

    private static func parseBlock(_ block: String) -> AIStreamEvent? {
        let lines = block.components(separatedBy: "\n")
        var eventName = ""
        var dataLines: [String] = []
        for line in lines {
            if line.isEmpty || line.hasPrefix(":") { continue }
            if line.hasPrefix("event:") {
                eventName = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:") {
                var val = String(line.dropFirst(5))
                if val.hasPrefix(" ") { val.removeFirst() }
                dataLines.append(val)
            }
        }
        let rawData = dataLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawData.isEmpty, rawData != "[DONE]" else { return nil }
        guard let data = rawData.data(using: .utf8),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }

        switch eventName {
        case "meta":
            return .meta(
                interactionId: (json["interactionId"] as? String) ?? "",
                model: (json["model"] as? String) ?? "",
                attachedImages: (json["attachedImages"] as? Int) ?? 0
            )
        case "delta":
            guard let text = json["text"] as? String, !text.isEmpty else { return nil }
            return .delta(text)
        case "done":
            let usage = json["usage"] as? [String: Any]
            let tokens = usage?["total_tokens"] as? Int
            let status = (json["status"] as? String) ?? "completed"
            let truncated = (json["truncated"] as? Bool) ?? (status == "incomplete")
            return .done(
                interactionId: (json["interactionId"] as? String) ?? "",
                status: status,
                truncated: truncated,
                totalTokens: tokens
            )
        case "error":
            let msg = (json["error"] as? String) ?? "生成过程中断，请重试"
            return .error(msg)
        default:
            if let text = json["text"] as? String, !text.isEmpty {
                return .delta(text)
            }
            return nil
        }
    }
}

public protocol SSETransport: Sendable {
    func stream(_ request: URLRequest) async throws -> (HTTPURLResponse, AsyncThrowingStream<Data, Error>)
}

public struct URLSessionSSETransport: SSETransport {
    public init() {}

    public func stream(_ request: URLRequest) async throws -> (HTTPURLResponse, AsyncThrowingStream<Data, Error>) {
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw AITutorServiceError(message: "无效的网络响应")
        }
        let bodyStream = AsyncThrowingStream<Data, Error> { continuation in
            let task = Task {
                var chunk = Data()
                chunk.reserveCapacity(1024)
                do {
                    for try await byte in bytes {
                        if Task.isCancelled { break }
                        chunk.append(byte)
                        if byte == 0x0A || chunk.count >= 1024 {
                            continuation.yield(chunk)
                            chunk.removeAll(keepingCapacity: true)
                        }
                    }
                    if !chunk.isEmpty {
                        continuation.yield(chunk)
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
        return (http, bodyStream)
    }
}

private struct AIAskRequestPayload: Encodable {
    let course: String
    let language: String
    let spoilerFree: Bool
    let model: String
    let prompt: String
    let question: AIQuestionContext?
    let previousInteractionId: String?
    let includeQuestionContext: Bool
    let attachments: [AIImageAttachment]?
}

private struct AIAPIErrorPayload: Decodable {
    let error: String?
    let code: String?
}

/// Native SSE streaming client for `/api/ai` (Gemini Interactions API proxy).
/// Never sends an `Origin` header, matching `CloudSyncService`.
public actor AITutorService {
    public let baseURL: String
    private let transport: SSETransport
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(
        baseURL: String = "https://biochem-quiz-alo.pages.dev",
        transport: SSETransport = URLSessionSSETransport()
    ) {
        self.baseURL = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self.transport = transport
    }

    public func streamAsk(
        course: CourseID,
        prompt: String,
        model: AIModelOption = .geminiHelium,
        language: QuestionLanguageMode = .zh,
        spoilerFree: Bool,
        question: AIQuestionContext?,
        previousInteractionId: String? = nil,
        includeQuestionContext: Bool = false,
        attachments: [AIImageAttachment] = [],
        passphrase rawKey: String
    ) -> AsyncThrowingStream<AIStreamEvent, Error> {
        let base = self.baseURL
        let transport = self.transport
        let encoder = self.encoder
        let decoder = self.decoder
        let key = PassphraseHelpers.normalized(rawKey)
        let apiLang = switch language {
        case .en: "en"
        case .bilingual: "both"
        case .zh: "zh"
        }

        return AsyncThrowingStream { continuation in
            let task = Task {
                guard PassphraseHelpers.isValidLength(key) else {
                    continuation.finish(throwing: AITutorServiceError(message: "请先在「设置」绑定有效口令后再使用 AI 助教", statusCode: 401, code: "missing_key"))
                    return
                }
                guard let url = URL(string: "\(base)/api/ai") else {
                    continuation.finish(throwing: AITutorServiceError(message: "AI 服务地址无效"))
                    return
                }

                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.timeoutInterval = 120
                req.cachePolicy = .reloadIgnoringLocalCacheData
                req.setValue(key, forHTTPHeaderField: "X-Sync-Key")
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue("text/event-stream", forHTTPHeaderField: "Accept")

                let payload = AIAskRequestPayload(
                    course: course.rawValue,
                    language: apiLang,
                    spoilerFree: spoilerFree,
                    model: model.rawValue,
                    prompt: prompt,
                    question: question,
                    previousInteractionId: (previousInteractionId?.isEmpty == false) ? previousInteractionId : nil,
                    includeQuestionContext: includeQuestionContext,
                    attachments: attachments.isEmpty ? nil : attachments
                )

                do {
                    req.httpBody = try encoder.encode(payload)
                } catch {
                    continuation.finish(throwing: AITutorServiceError(message: "提问编码失败：\(error.localizedDescription)"))
                    return
                }

                do {
                    let (http, byteStream) = try await transport.stream(req)
                    guard (200...299).contains(http.statusCode) else {
                        var errData = Data()
                        for try await chunk in byteStream {
                            errData.append(chunk)
                            if errData.count > 64_000 { break }
                        }
                        let apiErr = try? decoder.decode(AIAPIErrorPayload.self, from: errData)
                        continuation.finish(throwing: AITutorServiceError(
                            message: apiErr?.error ?? "AI 助教请求失败（HTTP \(http.statusCode)）",
                            statusCode: http.statusCode,
                            code: apiErr?.code
                        ))
                        return
                    }

                    var parser = SSEParser()
                    var pendingBytes = Data()
                    for try await chunk in byteStream {
                        if Task.isCancelled { break }
                        pendingBytes.append(chunk)
                        if let str = String(data: pendingBytes, encoding: .utf8) {
                            pendingBytes.removeAll(keepingCapacity: true)
                            for ev in parser.consume(str) {
                                continuation.yield(ev)
                            }
                        } else if pendingBytes.count > 8 {
                            let lossy = String(decoding: pendingBytes, as: UTF8.self)
                            pendingBytes.removeAll(keepingCapacity: true)
                            for ev in parser.consume(lossy) {
                                continuation.yield(ev)
                            }
                        }
                    }
                    if !pendingBytes.isEmpty {
                        let tail = String(decoding: pendingBytes, as: UTF8.self)
                        for ev in parser.consume(tail) {
                            continuation.yield(ev)
                        }
                    }
                    for ev in parser.finish() {
                        continuation.yield(ev)
                    }
                    continuation.finish()
                } catch {
                    if !Task.isCancelled {
                        continuation.finish(throwing: error)
                    } else {
                        continuation.finish()
                    }
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }
}
