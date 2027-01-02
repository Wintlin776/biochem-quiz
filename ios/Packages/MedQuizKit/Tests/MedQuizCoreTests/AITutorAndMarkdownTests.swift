import Foundation
import Testing
@testable import MedQuizCore

private final class MockSSETransport: SSETransport, @unchecked Sendable {
    let statusCode: Int
    let chunks: [Data]
    var lastRequest: URLRequest?

    init(statusCode: Int = 200, chunks: [String]) {
        self.statusCode = statusCode
        self.chunks = chunks.map { Data($0.utf8) }
    }

    func stream(_ request: URLRequest) async throws -> (HTTPURLResponse, AsyncThrowingStream<Data, Error>) {
        lastRequest = request
        let http = HTTPURLResponse(
            url: request.url!,
            statusCode: statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: nil
        )!
        let captured = chunks
        let s = AsyncThrowingStream<Data, Error> { cont in
            for c in captured { cont.yield(c) }
            cont.finish()
        }
        return (http, s)
    }
}

@Suite("AITutorService & MarkdownMathParser")
struct AITutorAndMarkdownTests {
    @Test("SSEParser handles split chunks, keep-alive comments, meta, delta, done(truncated), and error")
    func sseParsing() {
        var parser = SSEParser()
        #expect(parser.consume(": keep-alive\n\n").isEmpty)
        #expect(parser.consume("event: meta\ndata: {\"interactionId\":\"ix_1\",\"model\":\"gemini-helium\"").isEmpty)
        let ev1 = parser.consume(",\"attachedImages\":1}\n\nevent: delta\ndata: {\"text\":\"你好\"}\n\n")
        #expect(ev1 == [
            .meta(interactionId: "ix_1", model: "gemini-helium", attachedImages: 1),
            .delta("你好"),
        ])
        let ev2 = parser.consume("event: done\ndata: {\"interactionId\":\"ix_1\",\"status\":\"incomplete\",\"truncated\":true,\"usage\":{\"total_tokens\":42}}\n\n")
        #expect(ev2 == [
            .done(interactionId: "ix_1", status: "incomplete", truncated: true, totalTokens: 42),
        ])
        let ev3 = parser.consume("event: error\ndata: {\"error\":\"boom\"}\n\n")
        #expect(ev3 == [.error("boom")])
    }

    @Test("AITutorService streams without Origin header and surfaces HTTP 403/429 errors")
    func aiTutorStreamAndErrors() async throws {
        let okTransport = MockSSETransport(chunks: [
            "event: meta\ndata: {\"interactionId\":\"ix_ok\",\"model\":\"gemini-helium\",\"attachedImages\":0}\n\n",
            "event: delta\ndata: {\"text\":\"解释酶动力学\"}\n\n",
            "event: done\ndata: {\"interactionId\":\"ix_ok\",\"status\":\"completed\",\"truncated\":false}\n\n",
        ])
        let svc = AITutorService(baseURL: "https://example.invalid", transport: okTransport)
        var events: [AIStreamEvent] = []
        let stream = await svc.streamAsk(
            course: .biochem,
            prompt: "为什么选 A？",
            model: .geminiHelium,
            language: .bilingual,
            spoilerFree: true,
            question: AIQuestionContext(courseLabel: "生化", chapter: 1, type: "mcq", stem: "题干"),
            passphrase: "valid-passphrase-123"
        )
        for try await ev in stream { events.append(ev) }
        #expect(events.count == 3)
        #expect(okTransport.lastRequest?.value(forHTTPHeaderField: "Origin") == nil)
        #expect(okTransport.lastRequest?.value(forHTTPHeaderField: "X-Sync-Key") == "valid-passphrase-123")

        let errTransport = MockSSETransport(statusCode: 403, chunks: [#"{"error":"未开启 AI 权限","code":"ai_disabled"}"#])
        let errSvc = AITutorService(baseURL: "https://example.invalid", transport: errTransport)
        let errStream = await errSvc.streamAsk(
            course: .biochem,
            prompt: "hi",
            spoilerFree: false,
            question: AIQuestionContext(courseLabel: "生化", chapter: 1, type: "mcq", stem: "s"),
            passphrase: "valid-passphrase-123"
        )
        var caught: AITutorServiceError?
        do {
            for try await _ in errStream {}
        } catch let err as AITutorServiceError {
            caught = err
        }
        #expect(caught?.statusCode == 403)
        #expect(caught?.code == "ai_disabled")
    }

    @Test("readableMarkdown converts HTML tables, sub/sup, and fractions for Gemini context")
    func htmlToReadableMarkdown() {
        let html = "ATP + H<sub>2</sub>O 与 <span class=\"math\"><span class=\"frac\"><span class=\"num\">V<sub>max</sub></span><span class=\"den\">K<sub>m</sub></span></span></span><table><tr><th>甲</th><th>乙</th></tr><tr><td>1</td><td>2</td></tr></table>"
        let md = QuestionHTMLParser.readableMarkdown(from: html)
        #expect(md.contains("H_2O"))
        #expect(md.contains("| 甲 | 乙 |"))
        #expect(md.contains("| --- | --- |"))
        #expect(md.contains("| 1 | 2 |"))
    }

    @Test("MarkdownMathParser handles headings, lists, tables, code, math, and unclosed streaming lines without looping")
    func markdownStreamingSafety() {
        let full = """
        ### 核心考点

        - 关键指标：**$K_m$** 与 $\\mathrm{NAD}^+$
        - 价格 $5 不应被当成公式

        $$
        v = \\frac{V_{\\max}[S]}{K_m + [S]}
        $$

        | 参数 | 含义 |
        | --- | --- |
        | $K_m$ | 米氏常数 |

        ```swift
        let x = 1
        ```
        """
        let blocks = MarkdownMathParser.parse(full)
        #expect(blocks.contains { if case .heading(3, _) = $0.kind { true } else { false } })
        #expect(blocks.contains { if case .displayMath = $0.kind { true } else { false } })
        #expect(blocks.contains { if case .table = $0.kind { true } else { false } })
        #expect(blocks.contains { if case .codeBlock("swift", _) = $0.kind { true } else { false } })

        // Partial/unclosed streaming inputs must terminate cleanly
        let partials = ["### ", "| a | b", "$$\\frac{1}{2}", "```python\nprint(1)", "**unclosed", "$K_m"]
        for sample in partials {
            let parsed = MarkdownMathParser.parse(sample)
            #expect(parsed.count >= 0)
        }
    }
}
