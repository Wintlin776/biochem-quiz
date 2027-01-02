import MedQuizCore
import SwiftUI

struct CorrectionForumView: View {
    @Environment(AppModel.self) private var appModel

    @State private var selectedCourse: CourseID? = nil
    @State private var threshold: Int?
    @State private var items: [CorrectionItem] = []
    @State private var stemCache: [String: Question] = [:]
    @State private var loading = false
    @State private var errorMessage: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("纠错讨论")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    Spacer()
                    Button {
                        Task { await loadFeed() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 12, weight: .medium))
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                    .disabled(loading)
                    .help("刷新")
                    .accessibilityLabel("刷新")
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ClinicalChip(title: "全部", active: selectedCourse == nil) {
                            selectedCourse = nil
                            Task { await loadFeed() }
                        }
                        if let courses = appModel.contentIndex?.courses {
                            ForEach(courses) { c in
                                ClinicalChip(title: c.shortName, active: selectedCourse == c.id) {
                                    selectedCourse = c.id
                                    Task { await loadFeed() }
                                }
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 0) {
                    if let errorMessage {
                        Text(errorMessage)
                            .font(.system(size: 13))
                            .foregroundStyle(ClinicalTheme.wrongColor)
                            .padding(20)
                    } else if loading && items.isEmpty {
                        HStack(spacing: 10) {
                            ProgressView().controlSize(.small)
                            Text("正在加载纠错讨论…")
                                .font(.system(size: 13))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 56)
                    } else if items.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "bubble.left.and.text.bubble.right")
                                .font(.system(size: 26, weight: .light))
                                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                            Text("暂无纠错讨论")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 56)
                    } else {
                        ClinicalHairline()
                        ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                            ForumDiscussionRow(
                                item: item,
                                threshold: threshold,
                                courseEntry: item.courseID.flatMap { appModel.courseEntry(for: $0) },
                                stemPreview: previewText(for: item)
                            ) {
                                openThread(item)
                            }
                            if idx < items.count - 1 {
                                ClinicalHairline(color: ClinicalTheme.hairlineColor.opacity(0.65)).padding(.leading, 12)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 32)
            .padding(.top, 8)
            .padding(.bottom, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(ClinicalTheme.canvasColor)
        .task {
            await loadFeed()
        }
    }

    private func previewText(for item: CorrectionItem) -> String {
        let courseID = item.courseID ?? .biochem
        let key = "\(courseID.rawValue)::\(item.question)"
        if let q = stemCache[key] {
            return QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse(q.stem))
                .replacingOccurrences(of: "\n", with: " ")
        }
        return item.question
    }

    private func loadFeed() async {
        loading = true
        defer { loading = false }
        errorMessage = nil
        do {
            let feed = try await appModel.corrections.fetchForumFeed(
                course: selectedCourse,
                passphrase: appModel.currentPassphrase
            )
            threshold = feed.threshold
            items = feed.items
            enrichQuestionCache(for: feed.items)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func enrichQuestionCache(for list: [CorrectionItem]) {
        var neededByCourseChapter: [CourseID: Set<Int>] = [:]
        for it in list {
            guard let cid = it.courseID else { continue }
            let key = "\(cid.rawValue)::\(it.question)"
            if stemCache[key] == nil {
                neededByCourseChapter[cid, default: []].insert(it.chapter)
            }
        }
        guard !neededByCourseChapter.isEmpty else { return }
        var updated = stemCache
        for (cid, chapters) in neededByCourseChapter {
            for ch in chapters {
                if let shard = try? appModel.repository.loadQuestions(courseID: cid, chapter: ch) {
                    for q in shard {
                        updated["\(cid.rawValue)::\(q.id)"] = q
                    }
                }
            }
        }
        stemCache = updated
    }

    private func openThread(_ item: CorrectionItem) {
        guard let cid = item.courseID, let course = appModel.courseEntry(for: cid) else { return }
        let key = "\(cid.rawValue)::\(item.question)"
        let q = stemCache[key] ?? Question(
            id: item.question,
            chapter: item.chapter,
            type: "mcq",
            stem: "题目编号：\(item.question)"
        )
        appModel.onOpenInspector?(.feedback(course: course, question: q) {
            appModel.onCloseInspector?()
            Task { await jumpToPractice(course: course, targetQuestion: q) }
        })
    }

    private func jumpToPractice(course: CourseIndexEntry, targetQuestion: Question) async {
        let chQs = (try? appModel.repository.loadQuestions(courseID: course.id, chapter: targetQuestion.chapter)) ?? [targetQuestion]
        let recs = (try? await appModel.database?.loadRecords(course: course.id)) ?? [:]
        appModel.onOpenQuiz?(
            GlobalResumeLaunchPayload(
                course: course,
                title: "\(course.shortName) · 第 \(targetQuestion.chapter) 章",
                questions: chQs,
                initialQuestionID: targetQuestion.id,
                records: recs
            ),
            false
        )
    }
}

private struct ForumDiscussionRow: View {
    let item: CorrectionItem
    let threshold: Int?
    let courseEntry: CourseIndexEntry?
    let stemPreview: String
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        let courseID = item.courseID ?? .biochem
        let tint = AppTheme.style(for: courseID).tint

        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(courseEntry?.shortName ?? courseID.rawValue)
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .foregroundStyle(tint)
                    Text("第 \(item.chapter) 章")
                        .font(.system(size: 11.5).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    if item.resolved {
                        Text("已处理")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.correctColor)
                    }
                    Spacer()
                    if let threshold, !item.resolved {
                        Text("\(item.votes)/\(threshold) 票")
                            .font(.system(size: 11.5).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.fuzzyColor)
                    } else {
                        Text("\(item.votes) 票")
                            .font(.system(size: 11.5).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    }
                    HStack(spacing: 3) {
                        Image(systemName: "bubble.right")
                        Text("\(item.commentCount ?? 0)")
                    }
                    .font(.system(size: 11.5).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                }

                Text(stemPreview)
                    .font(.system(size: 13.5))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isHovering ? ClinicalTheme.hoverColor : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
    }
}
