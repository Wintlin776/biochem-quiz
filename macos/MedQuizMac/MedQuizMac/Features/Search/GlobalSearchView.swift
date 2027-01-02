import MedQuizCore
import SwiftUI

struct GlobalSearchView: View {
    @Environment(AppModel.self) private var appModel

    @State private var hits: [QuestionSearchHit] = []
    @State private var highlightedIndex: Int = 0

    private var trimmedQuery: String {
        appModel.globalSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text(trimmedQuery.isEmpty ? "全局搜索" : "搜索「\(trimmedQuery)」")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    .lineLimit(1)
                Spacer()
                if !trimmedQuery.isEmpty {
                    Text("共 \(hits.count) 条匹配")
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                }
            }

            if let courses = appModel.contentIndex?.courses {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ClinicalChip(title: "全部", active: appModel.globalSearchScope == nil) {
                            appModel.globalSearchScope = nil
                            runSearch()
                        }
                        ForEach(courses) { c in
                            ClinicalChip(title: c.shortName, active: appModel.globalSearchScope == c.id) {
                                appModel.globalSearchScope = c.id
                                runSearch()
                            }
                        }
                    }
                }
            }

            Group {
                if appModel.isIndexingSearch && !appModel.searchReady {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("正在建立 6,553 题本地全文索引…")
                            .font(.system(size: 13))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if trimmedQuery.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 26, weight: .light))
                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                        Text("在左侧边栏输入关键词检索全库题目")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        Text("按 ⌘K 聚焦搜索框；支持中英文题干、选项、答案、解析与生化符号。")
                            .font(.system(size: 12.5))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if hits.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "text.magnifyingglass")
                            .font(.system(size: 26, weight: .light))
                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                        Text("未找到匹配「\(trimmedQuery)」的题目")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    VStack(spacing: 0) {
                        ClinicalHairline()
                        ScrollViewReader { proxy in
                            ScrollView {
                                LazyVStack(spacing: 0) {
                                    ForEach(Array(hits.enumerated()), id: \.element.id) { idx, hit in
                                        let courseName = appModel.courseEntry(for: hit.course)?.shortName ?? hit.course.rawValue
                                        let chapterTitle = appModel.chapterTitlesByCourse[hit.course]?[hit.chapter] ?? "第 \(hit.chapter) 章"
                                        let tint = AppTheme.style(for: hit.course).tint
                                        SearchHitRow(
                                            courseName: courseName,
                                            chapterTitle: chapterTitle,
                                            subType: hit.subType,
                                            preview: hit.stemPreview,
                                            tint: tint,
                                            selected: idx == highlightedIndex
                                        ) {
                                            openHit(hit)
                                        }
                                        .id(idx)
                                        if idx < hits.count - 1 {
                                            ClinicalHairline(color: ClinicalTheme.hairlineColor.opacity(0.65)).padding(.leading, 12)
                                        }
                                    }
                                }
                            }
                            .onChange(of: highlightedIndex) { _, newIdx in
                                proxy.scrollTo(newIdx)
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(.horizontal, 32)
        .padding(.vertical, 18)
        .background(ClinicalTheme.canvasColor)
        .onChange(of: appModel.globalSearchQuery, initial: true) { _, _ in runSearch() }
        .onChange(of: appModel.globalSearchScope) { _, _ in runSearch() }
        .onKeyPress(.downArrow) {
            if !hits.isEmpty { highlightedIndex = min(hits.count - 1, highlightedIndex + 1) }
            return .handled
        }
        .onKeyPress(.upArrow) {
            if !hits.isEmpty { highlightedIndex = max(0, highlightedIndex - 1) }
            return .handled
        }
        .onKeyPress(.return) {
            if hits.indices.contains(highlightedIndex) {
                openHit(hits[highlightedIndex])
                return .handled
            }
            return .ignored
        }
        .task {
            if !appModel.searchReady {
                await appModel.rebuildSearchIndexIfNeeded()
            }
        }
    }

    private func runSearch() {
        guard !trimmedQuery.isEmpty, let database = appModel.database else {
            hits = []
            highlightedIndex = 0
            return
        }
        let scope = appModel.globalSearchScope
        let q = trimmedQuery
        Task {
            if let results = try? await database.searchQuestions(query: q, course: scope, limit: 80) {
                hits = results
                highlightedIndex = 0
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
            let chTitle = appModel.chapterTitlesByCourse[hit.course]?[hit.chapter] ?? "第 \(hit.chapter) 章"
            appModel.onOpenQuiz?(
                GlobalResumeLaunchPayload(
                    course: course,
                    title: chTitle,
                    questions: qs,
                    initialQuestionID: hit.questionId,
                    records: records
                ),
                false
            )
        }
    }
}

private struct SearchHitRow: View {
    let courseName: String
    let chapterTitle: String
    let subType: String
    let preview: String
    let tint: Color
    let selected: Bool
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(courseName)
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .foregroundStyle(tint)
                    Text(chapterTitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        .lineLimit(1)
                    Text("·")
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    Text(subType)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    Spacer()
                }
                Text(preview)
                    .font(.system(size: 13.5))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(selected ? ClinicalTheme.activePillColor : (isHovering ? ClinicalTheme.hoverColor : .clear), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
    }
}
