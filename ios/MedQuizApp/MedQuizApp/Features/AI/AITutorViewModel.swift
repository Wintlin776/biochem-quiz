import Foundation
import MedQuizCore
import Observation
import UIKit

struct AIPendingImage: Identifiable, Equatable {
    let id = UUID()
    let mimeType: String
    let dataBase64: String
    let thumbnail: UIImage

    static func == (lhs: AIPendingImage, rhs: AIPendingImage) -> Bool {
        lhs.id == rhs.id
    }
}

struct AIChatMessage: Identifiable, Equatable {
    enum Role: Equatable {
        case user
        case assistant
    }

    let id = UUID()
    let role: Role
    var text: String
    var modelLabel: String?
    var attachmentCount: Int = 0
    var isStreaming: Bool = false
}

@Observable
@MainActor
final class AITutorViewModel {
    let course: CourseIndexEntry
    let question: Question
    let chapterTitle: String?
    let record: StudyRecord
    let isAnswerRevealed: Bool
    let appModel: AppModel

    var messages: [AIChatMessage] = []
    var draftPrompt = ""
    var selectedModel: AIModelOption
    var pendingAttachments: [AIPendingImage] = []
    var isStreaming = false
    var interactionID: String?
    var errorMessage: String?
    var isTruncated = false

    private var streamTask: Task<Void, Never>?
    private var flushTask: Task<Void, Never>?
    private var pendingBuffer = ""
    private var activeAssistantID: UUID?

    var spoilerFree: Bool { !isAnswerRevealed }

    var quickPrompts: [String] {
        if spoilerFree {
            return [
                "给我解题思路（不要剧透答案）",
                "帮我拆解题干中的关键线索",
                "易混概念如何区分？",
            ]
        } else {
            return [
                "逐项分析为什么其他选项不对",
                "讲清背后的底层机制",
                "用对比表格或口诀帮我记忆",
            ]
        }
    }

    init(
        course: CourseIndexEntry,
        question: Question,
        chapterTitle: String?,
        record: StudyRecord,
        isAnswerRevealed: Bool,
        appModel: AppModel
    ) {
        self.course = course
        self.question = question
        self.chapterTitle = chapterTitle
        self.record = record
        self.isAnswerRevealed = isAnswerRevealed
        self.appModel = appModel
        self.selectedModel = appModel.preferredAIModel
    }

    func selectModel(_ model: AIModelOption) {
        selectedModel = model
        appModel.preferredAIModel = model
    }

    func addAttachment(data rawData: Data) {
        guard pendingAttachments.count < 2 else { return }
        guard let img = UIImage(data: rawData) else { return }
        let resized = Self.downscaleImage(img, maxDimension: 1400)
        guard let jpegData = resized.jpegData(compressionQuality: 0.78) else { return }
        let base64 = jpegData.base64EncodedString()
        pendingAttachments.append(AIPendingImage(
            mimeType: "image/jpeg",
            dataBase64: base64,
            thumbnail: resized
        ))
    }

    func removeAttachment(id: UUID) {
        pendingAttachments.removeAll { $0.id == id }
    }

    func sendDraft() {
        let prompt = draftPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return }
        draftPrompt = ""
        send(prompt: prompt)
    }

    func send(prompt rawPrompt: String) {
        let prompt = rawPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty, !isStreaming else { return }
        guard let passphrase = appModel.currentPassphrase, appModel.isSignedIn else {
            errorMessage = "请先在「设置」绑定统一同步口令后再使用 AI 助教。"
            return
        }

        errorMessage = nil
        isTruncated = false

        let outgoingAttachments = pendingAttachments.map {
            AIImageAttachment(mimeType: $0.mimeType, data: $0.dataBase64)
        }
        let sentCount = outgoingAttachments.count
        pendingAttachments.removeAll()

        messages.append(AIChatMessage(role: .user, text: prompt, attachmentCount: sentCount))
        let assistantMsg = AIChatMessage(
            role: .assistant,
            text: "",
            modelLabel: selectedModel.shortLabel,
            isStreaming: true
        )
        let targetID = assistantMsg.id
        activeAssistantID = targetID
        messages.append(assistantMsg)
        pendingBuffer = ""
        isStreaming = true

        let ctx = AIQuestionContext.make(
            course: course,
            question: question,
            chapterTitle: chapterTitle,
            record: record,
            spoilerFree: spoilerFree
        )
        let prevID = interactionID
        let model = selectedModel
        let lang = appModel.preferences.languageMode
        let isFirstTurn = prevID == nil
        let cid = course.id
        let service = appModel.aiTutor
        let spoiler = spoilerFree

        streamTask = Task { @MainActor [weak self] in
            guard let self else { return }
            let stream = await service.streamAsk(
                course: cid,
                prompt: prompt,
                model: model,
                language: lang,
                spoilerFree: spoiler,
                question: ctx,
                previousInteractionId: prevID,
                includeQuestionContext: isFirstTurn,
                attachments: outgoingAttachments,
                passphrase: passphrase
            )

            do {
                for try await event in stream {
                    if Task.isCancelled { break }
                    switch event {
                    case .meta(let ixID, _, _):
                        if !ixID.isEmpty { self.interactionID = ixID }
                    case .delta(let chunk):
                        self.pendingBuffer.append(chunk)
                        self.scheduleFlush()
                    case .done(let ixID, _, let truncated, _):
                        if !ixID.isEmpty { self.interactionID = ixID }
                        self.isTruncated = truncated
                    case .error(let msg):
                        self.errorMessage = msg
                    }
                }
            } catch {
                if !Task.isCancelled {
                    self.errorMessage = error.localizedDescription
                }
            }

            self.flushNow()
            if let idx = self.messages.firstIndex(where: { $0.id == targetID }) {
                self.messages[idx].isStreaming = false
                if self.messages[idx].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    self.messages.remove(at: idx)
                }
            }
            self.isStreaming = false
            self.activeAssistantID = nil
            self.streamTask = nil
        }
    }

    func continueTruncated() {
        guard !isStreaming else { return }
        send(prompt: "请从刚才中断处继续完成剩余解析，不要重复前面已经输出的内容。")
    }

    func stop() {
        streamTask?.cancel()
        streamTask = nil
        flushNow()
        if let targetID = activeAssistantID,
           let idx = messages.firstIndex(where: { $0.id == targetID }) {
            messages[idx].isStreaming = false
        }
        activeAssistantID = nil
        isStreaming = false
    }

    func clearConversation() {
        stop()
        messages.removeAll()
        interactionID = nil
        errorMessage = nil
        isTruncated = false
        pendingAttachments.removeAll()
    }

    private func scheduleFlush() {
        guard flushTask == nil else { return }
        flushTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(60))
            guard let self else { return }
            self.flushTask = nil
            self.flushNow()
        }
    }

    private func flushNow() {
        flushTask?.cancel()
        flushTask = nil
        guard !pendingBuffer.isEmpty, let targetID = activeAssistantID else { return }
        let chunk = pendingBuffer
        pendingBuffer = ""
        if let idx = messages.firstIndex(where: { $0.id == targetID }) {
            messages[idx].text.append(chunk)
        }
    }

    private static func downscaleImage(_ image: UIImage, maxDimension: CGFloat) -> UIImage {
        let size = image.size
        let longest = max(size.width, size.height)
        guard longest > maxDimension, longest > 0 else { return image }
        let scale = maxDimension / longest
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let renderer = UIGraphicsImageRenderer(size: target)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }
}
