import MedQuizCore
import SwiftUI

struct QuestionFeedbackSheet: View {
    @Environment(AppModel.self) private var appModel

    let course: CourseIndexEntry
    let question: Question
    let onPracticeQuestion: (() -> Void)?

    @State private var threshold: Int?
    @State private var item: CorrectionItem?
    @State private var comments: [CorrectionComment] = []
    @State private var hasMore = false
    @State private var loading = true
    @State private var submitting = false
    @State private var commentDraft = ""
    @State private var feedbackMessage: (text: String, isError: Bool)?
    @FocusState private var composerFocused: Bool

    init(
        course: CourseIndexEntry,
        question: Question,
        onPracticeQuestion: (() -> Void)? = nil
    ) {
        self.course = course
        self.question = question
        self.onPracticeQuestion = onPracticeQuestion
    }

    private var tint: Color { AppTheme.style(for: course.id).tint }

    var body: some View {
        VStack(spacing: 0) {
            if let onPracticeQuestion {
                HStack {
                    Spacer()
                    Button {
                        onPracticeQuestion()
                    } label: {
                        HStack(spacing: 4) {
                            Text("在刷题页打开")
                            Image(systemName: "arrow.right")
                                .font(.system(size: 10, weight: .semibold))
                        }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                ClinicalHairline()
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    questionHeader
                    ClinicalHairline()
                    voteSection
                    ClinicalHairline()
                    commentsSection
                }
                .padding(14)
            }

            ClinicalHairline()
            composerBar
        }
        .background(ClinicalTheme.railColor)
        .task {
            await reloadAll()
        }
    }

    private var questionHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(course.shortName)
                    .font(.system(size: 11, weight: .semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2.5)
                    .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .foregroundStyle(tint)
                Text("第 \(question.chapter) 章")
                    .font(.system(size: 11.5).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                if let st = question.subType {
                    Text(st)
                        .font(.system(size: 11.5))
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                }
                Spacer()
                if let item {
                    if item.resolved {
                        Text("已处理")
                            .font(.system(size: 11, weight: .semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(ClinicalTheme.correctColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                            .foregroundStyle(ClinicalTheme.correctColor)
                    } else if let threshold {
                        Text("\(item.votes) / \(threshold) 票")
                            .font(.system(size: 11.5, weight: .semibold).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.fuzzyColor)
                    } else {
                        Text("\(item.votes) 票")
                            .font(.system(size: 11.5, weight: .semibold).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.fuzzyColor)
                    }
                }
            }

            RichContentView(question.stem, fontSize: 14)
                .lineLimit(5)
        }
    }

    private var voteSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("提交社区反馈")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)

            HStack(spacing: 8) {
                ForEach(CorrectionReason.allCases) { reason in
                    let isActive = (reason == .quality && item?.quality == true) || (reason == .scope && item?.scope == true)
                    Button {
                        Task { await vote(reason) }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: reason == .quality ? "exclamationmark.bubble" : "eye.slash")
                                .font(.system(size: 11.5, weight: .semibold))
                            Text(reason.displayName)
                                .font(.system(size: 12.5, weight: .medium))
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background(
                            isActive ? ClinicalTheme.accentSoftColor : ClinicalTheme.subtleColor,
                            in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                        )
                        .foregroundStyle(isActive ? ClinicalTheme.accentColor : ClinicalTheme.inkPrimaryColor)
                    }
                    .buttonStyle(.plain)
                    .disabled(submitting || item?.resolved == true)
                }
            }

            if let feedbackMessage {
                Text(feedbackMessage.text)
                    .font(.system(size: 12))
                    .foregroundStyle(feedbackMessage.isError ? ClinicalTheme.wrongColor : ClinicalTheme.correctColor)
            } else if !appModel.isSignedIn {
                Text("当前为只读浏览，前往「设置」绑定口令后可参与投票与评论。")
                    .font(.system(size: 11.5))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            }
        }
    }

    private var commentsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("共享讨论（\(comments.count)）")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                Spacer()
                if loading {
                    ProgressView().controlSize(.mini)
                }
            }

            if !loading && comments.isEmpty {
                Text("暂无讨论。提交反馈后即可在此补充教材页码、依据或修订建议。")
                    .font(.system(size: 12.5))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    .padding(.vertical, 6)
            } else {
                ForEach(comments) { c in
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text(c.mine ? "我的留言" : "同学留言")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(c.mine ? ClinicalTheme.accentColor : ClinicalTheme.inkSecondaryColor)
                            Spacer()
                            Text(Date(timeIntervalSince1970: c.createdAt / 1000.0).formatted(date: .abbreviated, time: .shortened))
                                .font(.system(size: 11).monospacedDigit())
                                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                            if c.canDelete && appModel.isSignedIn {
                                Button(role: .destructive) {
                                    Task { await deleteComment(c.id) }
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.system(size: 11))
                                }
                                .buttonStyle(.plain)
                                .foregroundStyle(ClinicalTheme.wrongColor)
                                .accessibilityLabel("删除评论")
                            }
                        }
                        Text(c.content)
                            .font(.system(size: 12.5))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                            .textSelection(.enabled)
                    }
                    .padding(.vertical, 4)
                    ClinicalHairline()
                }

                if hasMore, let lastID = comments.last?.id {
                    Button("加载更多讨论") {
                        Task { await loadMoreComments(before: lastID) }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                    .frame(maxWidth: .infinity)
                }
            }
        }
    }

    private var composerBar: some View {
        HStack(alignment: .bottom, spacing: 6) {
            TextField(
                item == nil ? "先提交上方反馈后再评论…" : "补充依据或教材页码（1～500 字）",
                text: $commentDraft,
                axis: .vertical
            )
            .textFieldStyle(.plain)
            .font(.system(size: 12.5))
            .lineLimit(1...5)
            .focused($composerFocused)
            .padding(.horizontal, 6)
            .padding(.vertical, 5)
            .disabled(!appModel.isSignedIn || submitting)
            .onKeyPress(.return, phases: .down) { press in
                if press.modifiers.contains(.command) {
                    Task { await sendComment() }
                    return .handled
                }
                return .ignored
            }

            Button {
                Task { await sendComment() }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(canSendComment ? ClinicalTheme.onPrimaryBtnColor : ClinicalTheme.inkTertiaryColor)
                    .frame(width: 26, height: 26)
                    .background(canSendComment ? ClinicalTheme.primaryBtnColor : ClinicalTheme.subtleColor, in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSendComment || submitting)
            .help("发送评论 (⌘↵)")
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(ClinicalTheme.paperColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(composerFocused ? ClinicalTheme.strongBorderColor : ClinicalTheme.hairlineColor, lineWidth: composerFocused ? 1.0 : 0.75)
        )
        .padding(10)
    }

    private var canSendComment: Bool {
        appModel.isSignedIn && !commentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func reloadAll() async {
        loading = true
        defer { loading = false }
        let key = appModel.currentPassphrase
        if let res = try? await appModel.corrections.fetchCourseCorrections(course: course.id, passphrase: key) {
            threshold = res.threshold
            item = res.items.first(where: { $0.question == question.id })
        }
        if let cRes = try? await appModel.corrections.fetchComments(course: course.id, questionID: question.id, passphrase: key) {
            comments = cRes.comments
            hasMore = cRes.more
        }
    }

    private func loadMoreComments(before: Int) async {
        guard let cRes = try? await appModel.corrections.fetchComments(
            course: course.id,
            questionID: question.id,
            passphrase: appModel.currentPassphrase,
            before: before
        ) else { return }
        comments.append(contentsOf: cRes.comments)
        hasMore = cRes.more
    }

    private func vote(_ reason: CorrectionReason) async {
        guard let key = appModel.currentPassphrase, appModel.isSignedIn else {
            feedbackMessage = ("请先前往「设置」绑定同步口令。", true)
            return
        }
        submitting = true
        defer { submitting = false }
        do {
            let res = try await appModel.corrections.submitFeedback(
                course: course.id,
                chapter: question.chapter,
                questionID: question.id,
                reason: reason,
                passphrase: key
            )
            threshold = res.threshold
            item = res.items.first(where: { $0.question == question.id })
            feedbackMessage = ("已记录你的反馈，感谢共建题库。", false)
        } catch {
            feedbackMessage = (error.localizedDescription, true)
        }
    }

    private func sendComment() async {
        guard let key = appModel.currentPassphrase, appModel.isSignedIn else { return }
        let text = commentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count <= 500 else {
            feedbackMessage = ("请输入 1～500 字评论。", true)
            return
        }
        submitting = true
        defer { submitting = false }
        do {
            try await appModel.corrections.postComment(
                course: course.id,
                questionID: question.id,
                content: text,
                passphrase: key
            )
            commentDraft = ""
            feedbackMessage = ("留言已发布。", false)
            await reloadAll()
        } catch {
            feedbackMessage = (error.localizedDescription, true)
        }
    }

    private func deleteComment(_ id: Int) async {
        guard let key = appModel.currentPassphrase, appModel.isSignedIn else { return }
        do {
            try await appModel.corrections.deleteComment(
                course: course.id,
                questionID: question.id,
                commentID: id,
                passphrase: key
            )
            comments.removeAll { $0.id == id }
        } catch {
            feedbackMessage = (error.localizedDescription, true)
        }
    }
}
