import MedQuizCore
import SwiftUI

private struct ForumThreadPayload: Identifiable {
    let id = UUID()
    let course: CourseIndexEntry
    let question: Question
}

struct CorrectionForumView: View {
    @Environment(AppModel.self) private var appModel

    let onPracticeQuestion: (CourseIndexEntry, [Question], [String: StudyRecord], String, String) -> Void

    @State private var selectedCourse: CourseID? = nil
    @State private var threshold: Int?
    @State private var items: [CorrectionItem] = []
    @State private var stemCache: [String: Question] = [:]
    @State private var loading = false
    @State private var errorMessage: String?
    @State private var activeThread: ForumThreadPayload?

    var body: some View {
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    filterChip(title: "全部", active: selectedCourse == nil) {
                        selectedCourse = nil
                        Task { await loadFeed() }
                    }
                    if let courses = appModel.contentIndex?.courses {
                        ForEach(courses) { c in
                            filterChip(title: c.shortName, active: selectedCourse == c.id) {
                                selectedCourse = c.id
                                Task { await loadFeed() }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }

            Divider()

            List {
                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.wrongColor)
                    }
                } else if loading && items.isEmpty {
                    ProgressView("正在加载纠错讨论…")
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 28)
                        .listRowSeparator(.hidden)
                } else if items.isEmpty {
                    ContentUnavailableView(
                        "暂无纠错讨论",
                        systemImage: "bubble.left.and.text.bubble.right",
                        description: Text("刷题时点底栏「···」即可提交题目反馈并开启讨论。")
                    )
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                } else {
                    ForEach(items) { item in
                        let courseID = item.courseID ?? .biochem
                        let tint = AppTheme.style(for: courseID).tint
                        let cacheKey = "\(courseID.rawValue)::\(item.question)"
                        let q = stemCache[cacheKey]
                        let preview = q.map {
                            QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse($0.stem))
                                .replacingOccurrences(of: "\n", with: " ")
                        } ?? item.question

                        Button {
                            openThread(item)
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 8) {
                                    Text(appModel.courseEntry(for: courseID)?.shortName ?? courseID.rawValue)
                                        .font(.caption2.weight(.semibold))
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(tint.opacity(0.14), in: Capsule())
                                        .foregroundStyle(tint)
                                    Text("第 \(item.chapter) 章")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                    if item.resolved {
                                        Text("已处理")
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(AppTheme.correctColor)
                                    }
                                    Spacer()
                                    if let threshold, !item.resolved {
                                        Text("\(item.votes)/\(threshold) 票")
                                            .font(.caption2.monospacedDigit())
                                            .foregroundStyle(AppTheme.fuzzyColor)
                                    } else {
                                        Text("\(item.votes) 票")
                                            .font(.caption2.monospacedDigit())
                                            .foregroundStyle(.secondary)
                                    }
                                    HStack(spacing: 3) {
                                        Image(systemName: "bubble.right")
                                        Text("\(item.commentCount ?? 0)")
                                    }
                                    .font(.caption2.monospacedDigit())
                                    .foregroundStyle(.secondary)
                                }

                                Text(preview)
                                    .font(.subheadline)
                                    .foregroundStyle(.primary)
                                    .lineLimit(2)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .background(Color(.systemBackground))
            .refreshable {
                await loadFeed()
            }
        }
        .task {
            await loadFeed()
        }
        .sheet(item: $activeThread) { payload in
            QuestionFeedbackSheet(
                course: payload.course,
                question: payload.question,
                onPracticeQuestion: {
                    Task { await jumpToPractice(course: payload.course, targetQuestion: payload.question) }
                }
            )
        }
    }

    private func filterChip(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(active ? .semibold : .regular))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(
                    active ? AppTheme.brandTint.opacity(0.16) : Color(.tertiarySystemGroupedBackground),
                    in: Capsule()
                )
                .foregroundStyle(active ? AppTheme.brandTint : .primary)
        }
        .buttonStyle(.plain)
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
        activeThread = ForumThreadPayload(course: course, question: q)
    }

    private func jumpToPractice(course: CourseIndexEntry, targetQuestion: Question) async {
        let chQs = (try? appModel.repository.loadQuestions(courseID: course.id, chapter: targetQuestion.chapter)) ?? [targetQuestion]
        let recs = (try? await appModel.database?.loadRecords(course: course.id)) ?? [:]
        onPracticeQuestion(course, chQs, recs, "\(course.shortName) · 第 \(targetQuestion.chapter) 章", targetQuestion.id)
    }
}
