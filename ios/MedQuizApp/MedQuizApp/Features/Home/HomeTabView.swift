import MedQuizCore
import SwiftUI

struct HomeTabView: View {
    @Environment(AppModel.self) private var appModel
    @State private var showSearch = false
    @State private var showSignInPrompt = false

    private var isSyncing: Bool {
        switch appModel.cloudSyncState {
        case .verifying, .syncing: true
        default: false
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let banner = appModel.homeSyncBanner {
                        Text(banner.text)
                            .font(.subheadline)
                            .foregroundStyle(banner.isError ? AppTheme.wrongColor : AppTheme.correctColor)
                            .padding(.vertical, 10)
                        Divider()
                    }

                    if let error = appModel.loadError {
                        ContentUnavailableView(
                            "题库加载失败",
                            systemImage: "exclamationmark.triangle",
                            description: Text(error)
                        )
                    } else if let index = appModel.contentIndex {
                        coursesSection(index.courses)
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 180)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 100)
            }
            .background(Color(.systemBackground))
            .navigationTitle("MedQuiz")
            .refreshable {
                let ok = await appModel.syncProgressFromHome()
                if !ok { showSignInPrompt = true }
            }
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        showSearch = true
                    } label: {
                        Image(systemName: "magnifyingglass")
                    }
                    .accessibilityLabel("全局搜索题库")

                    Button {
                        Task {
                            let ok = await appModel.syncProgressFromHome()
                            if !ok { showSignInPrompt = true }
                        }
                    } label: {
                        if isSyncing {
                            ProgressView()
                        } else {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .disabled(isSyncing)
                    .accessibilityLabel("同步五科做题进度")
                }
            }
            .sheet(isPresented: $showSearch) {
                GlobalSearchView()
            }
            .alert("尚未绑定同步口令", isPresented: $showSignInPrompt) {
                Button("前往设置") {
                    appModel.selectedTab = .settings
                }
                Button("取消", role: .cancel) {}
            } message: {
                Text("绑定统一口令后可自动同步五科做题进度；如需更新 GitHub 题库内容，请前往「设置」页面操作。")
            }
            .navigationDestination(for: CourseIndexEntry.self) { course in
                CourseDetailView(course: course)
            }
        }
    }

    private func coursesSection(_ courses: [CourseIndexEntry]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(courses.enumerated()), id: \.element.id) { idx, course in
                let style = AppTheme.style(for: course.id)
                let summary = appModel.courseSummaries[course.id] ?? CourseSavedSummary()
                let progress = course.totalQuestions > 0 ? Double(summary.done) / Double(course.totalQuestions) : 0

                NavigationLink(value: course) {
                    VStack(spacing: 10) {
                        HStack(alignment: .center, spacing: 14) {
                            Capsule(style: .continuous)
                                .fill(style.tint)
                                .frame(width: 4, height: 28)

                            HStack(alignment: .center, spacing: 8) {
                                Text(course.name)
                                    .font(.headline)
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.86)
                                    .layoutPriority(1)
                                if course.bilingual {
                                    Text("双语")
                                        .font(.caption2.weight(.semibold))
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 3)
                                        .background(style.tint.opacity(0.14), in: Capsule())
                                        .foregroundStyle(style.tint)
                                        .fixedSize()
                                }
                            }

                            Spacer(minLength: 8)

                            Text(
                                summary.done > 0
                                    ? "\(summary.done.formatted()) / \(course.totalQuestions.formatted())"
                                    : course.totalQuestions.formatted()
                            )
                            .font(.subheadline.weight(.medium).monospacedDigit())
                            .foregroundStyle(.primary)
                            .fixedSize()

                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(style.tint.opacity(0.75))
                        }

                        if summary.done > 0 {
                            ProgressView(value: min(progress, 1.0))
                                .tint(style.tint)
                                .padding(.leading, 18)
                        }
                    }
                    .padding(.vertical, 18)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if idx < courses.count - 1 {
                    Divider()
                        .padding(.leading, 18)
                }
            }
        }
    }
}
