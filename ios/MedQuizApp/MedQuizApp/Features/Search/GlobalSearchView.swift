import MedQuizCore
import SwiftUI

private struct SearchLaunchPayload: Identifiable {
    let id = UUID()
    let course: CourseIndexEntry
    let title: String
    let questions: [Question]
    let initialQuestionID: String
    let records: [String: StudyRecord]
}

struct GlobalSearchView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel

    @State private var query = ""
    @State private var selectedCourse: CourseID?
    @State private var hits: [QuestionSearchHit] = []
    @State private var launchPayload: SearchLaunchPayload?

    var body: some View {
        NavigationStack {
            List {
                if let courses = appModel.contentIndex?.courses {
                    Section {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                scopeChip("全部", active: selectedCourse == nil) {
                                    selectedCourse = nil
                                    runSearch()
                                }
                                ForEach(courses) { c in
                                    scopeChip(c.shortName, active: selectedCourse == c.id) {
                                        selectedCourse = c.id
                                        runSearch()
                                    }
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                    .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    .listRowBackground(Color.clear)
                }

                if appModel.isIndexingSearch && !appModel.searchReady {
                    Section {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("正在建立 6,553 题本地全文索引…")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                } else if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    ContentUnavailableView(
                        "搜索全库题目",
                        systemImage: "magnifyingglass",
                        description: Text("支持中英文题干、选项、答案、解析与生化符号检索。")
                    )
                    .listRowBackground(Color.clear)
                } else if hits.isEmpty {
                    ContentUnavailableView.search(text: query)
                        .listRowBackground(Color.clear)
                } else {
                    Section("匹配结果（\(hits.count)）") {
                        ForEach(hits) { hit in
                            let courseName = appModel.courseEntry(for: hit.course)?.shortName ?? hit.course.rawValue
                            let tint = AppTheme.style(for: hit.course).tint
                            Button {
                                openHit(hit)
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    HStack(spacing: 6) {
                                        Text(courseName)
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(tint)
                                        Text("第 \(hit.chapter) 章")
                                            .font(.caption.monospacedDigit())
                                            .foregroundStyle(.secondary)
                                        Text(hit.subType)
                                            .font(.caption2)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color(.tertiarySystemGroupedBackground), in: Capsule())
                                            .foregroundStyle(.secondary)
                                    }
                                    Text(hit.stemPreview)
                                        .font(.subheadline)
                                        .foregroundStyle(.primary)
                                        .lineLimit(2)
                                }
                                .padding(.vertical, 3)
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("全局搜索")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "搜索题干、选项、答案或英文术语")
            .onChange(of: query) { _, _ in runSearch() }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .sheet(item: $launchPayload) { payload in
                NavigationStack {
                    QuizSessionView(
                        course: payload.course,
                        title: payload.title,
                        questions: payload.questions,
                        initialQuestionID: payload.initialQuestionID,
                        initialRecords: payload.records,
                        applyCourseFilterMemory: false,
                        onRecordsChanged: {
                            Task { await appModel.refreshSummaries() }
                        }
                    )
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("返回搜索") { launchPayload = nil }
                        }
                    }
                }
            }
            .task {
                if !appModel.searchReady {
                    await appModel.rebuildSearchIndexIfNeeded()
                }
            }
        }
    }

    private func scopeChip(_ title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(active ? .semibold : .regular))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(active ? AppTheme.brandTint.opacity(0.18) : Color(.secondarySystemGroupedBackground), in: Capsule())
                .foregroundStyle(active ? AppTheme.brandTint : .primary)
        }
        .buttonStyle(.plain)
    }

    private func runSearch() {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let database = appModel.database else {
            hits = []
            return
        }
        let scope = selectedCourse
        Task {
            if let results = try? await database.searchQuestions(query: trimmed, course: scope, limit: 80) {
                hits = results
            }
        }
    }

    private func openHit(_ hit: QuestionSearchHit) {
        guard let course = appModel.courseEntry(for: hit.course),
              let database = appModel.database else { return }
        Task {
            let qs = (try? appModel.repository.loadQuestions(courseID: hit.course, chapter: hit.chapter)) ?? []
            guard !qs.isEmpty else { return }
            let records = (try? await database.loadRecords(course: hit.course)) ?? [:]
            launchPayload = SearchLaunchPayload(
                course: course,
                title: "\(course.shortName) · 第 \(hit.chapter) 章",
                questions: qs,
                initialQuestionID: hit.questionId,
                records: records
            )
        }
    }
}
