import MedQuizCore
import SwiftUI

struct QuestionFeedbackSheet: View {
    @Environment(\.dismiss) private var dismiss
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
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    questionHeader

                    Divider()

                    voteSection

                    Divider()

                    commentsSection
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .contentMargins(.bottom, 12, for: .scrollContent)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                composerBar
            }
            .background(Color(.systemBackground))
            .navigationTitle("反馈与纠错讨论")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
                if let onPracticeQuestion {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("去做题") {
                            dismiss()
                            onPracticeQuestion()
                        }
                        .fontWeight(.semibold)
                    }
                }
            }
            .task {
                await reloadAll()
            }
        }
        .presentationDetents([.fraction(0.72), .large])
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }

    private var questionHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(course.shortName)
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(tint.opacity(0.14), in: Capsule())
                    .foregroundStyle(tint)
                Text("第 \(question.chapter) 章")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                if let st = question.subType {
                    Text(st)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if let item {
                    if item.resolved {
                        Text("已排除/已处理")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(AppTheme.correctColor.opacity(0.14), in: Capsule())
                            .foregroundStyle(AppTheme.correctColor)
                    } else if let threshold {
                        Text("\(item.votes) / \(threshold) 票")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(AppTheme.fuzzyColor)
                    } else {
                        Text("\(item.votes) 票")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(AppTheme.fuzzyColor)
                    }
                }
            }

            RichContentView(question.stem, fontSize: 15.5)
                .lineLimit(5)

            if course.bilingual,
               let stemEn = question.stemEn,
               !stemEn.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                RichContentView(stemEn, fontSize: 14, textColor: .secondary, script: .english)
                    .lineLimit(4)
            }
        }
    }

    private var voteSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("提交社区反馈")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            HStack(spacing: 10) {
                ForEach(CorrectionReason.allCases) { reason in
                    let isActive = (reason == .quality && item?.quality == true) || (reason == .scope && item?.scope == true)
                    Button {
                        Task { await vote(reason) }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: reason == .quality ? "exclamationmark.bubble" : "eye.slash")
                                .font(.caption.weight(.semibold))
                            Text(reason.displayName)
                                .font(.subheadline.weight(.medium))
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, minHeight: 42)
                        .background(
                            isActive ? tint.opacity(0.16) : Color(.tertiarySystemGroupedBackground),
                            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                        )
                        .foregroundStyle(isActive ? tint : .primary)
                    }
                    .buttonStyle(.plain)
                    .disabled(submitting || item?.resolved == true)
                }
            }

            if let feedbackMessage {
                Text(feedbackMessage.text)
                    .font(.caption)
                    .foregroundStyle(feedbackMessage.isError ? AppTheme.wrongColor : AppTheme.correctColor)
            } else if !appModel.isSignedIn {
                Text("当前为只读浏览，前往「设置」绑定口令后可参与投票与评论。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var commentsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("共享讨论（\(comments.count)）")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if loading {
                    ProgressView()
                        .scaleEffect(0.8)
                }
            }

            if !loading && comments.isEmpty {
                Text("暂无讨论。提交反馈后即可在此补充教材页码、依据或修订建议。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 8)
            } else {
                ForEach(comments) { c in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(c.mine ? "我的留言" : "同学留言")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(c.mine ? tint : .secondary)
                            Spacer()
                            Text(Date(timeIntervalSince1970: c.createdAt / 1000.0).formatted(date: .abbreviated, time: .shortened))
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.tertiary)
                            if c.canDelete && appModel.isSignedIn {
                                Button(role: .destructive) {
                                    Task { await deleteComment(c.id) }
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.caption2)
                                }
                                .buttonStyle(.borderless)
                                .accessibilityLabel("删除评论")
                            }
                        }
                        Text(c.content)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .textSelection(.enabled)
                    }
                    .padding(.vertical, 6)
                    Divider()
                }

                if hasMore, let lastID = comments.last?.id {
                    Button("加载更多讨论") {
                        Task { await loadMoreComments(before: lastID) }
                    }
                    .buttonStyle(.borderless)
                    .font(.subheadline)
                    .frame(maxWidth: .infinity)
                }
            }
        }
    }

    private var composerBar: some View {
        GlassEffectContainer {
            HStack(alignment: .bottom, spacing: 6) {
                TextField(
                    item == nil ? "先提交上方反馈后再评论…" : "补充依据或教材页码（1～500 字）",
                    text: $commentDraft,
                    axis: .vertical
                )
                .font(.body)
                .lineLimit(1...5)
                .padding(.leading, 14)
                .padding(.vertical, 9)
                .disabled(!appModel.isSignedIn || submitting)

                Button {
                    Task { await sendComment() }
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.white)
                        .frame(width: 30, height: 30)
                        .background(canSendComment ? tint : Color.secondary.opacity(0.32), in: Circle())
                }
                .disabled(!canSendComment || submitting)
                .padding(.trailing, 5)
                .padding(.bottom, 5)
                .accessibilityLabel("发送评论")
            }
            .frame(minHeight: 40)
            .glassEffect(.regular.interactive(), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 8)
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
