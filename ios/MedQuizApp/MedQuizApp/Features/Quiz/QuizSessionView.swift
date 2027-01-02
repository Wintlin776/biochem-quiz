import MedQuizCore
import SwiftUI

struct QuizSessionView: View {
    @Environment(AppModel.self) private var appModel
    @State private var viewModel: QuizSessionViewModel?
    @State private var showAnswerSheet = false
    @State private var showFilterSheet = false
    @State private var showAITutor = false
    @State private var showFeedbackSheet = false
    @State private var didTrackSession = false

    let course: CourseIndexEntry
    let title: String
    let questions: [Question]
    let initialQuestionID: String?
    let initialRecords: [String: StudyRecord]
    var applyCourseFilterMemory: Bool = true
    let onRecordsChanged: () -> Void

    var body: some View {
        Group {
            if let vm = viewModel {
                sessionBody(vm)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color(.systemBackground))
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .onAppear {
            if !didTrackSession {
                didTrackSession = true
                appModel.enterQuizSession()
            }
            if viewModel == nil {
                viewModel = QuizSessionViewModel(
                    course: course,
                    title: title,
                    questions: questions,
                    initialQuestionID: initialQuestionID,
                    initialRecords: initialRecords,
                    repository: appModel.repository,
                    database: appModel.database,
                    preferences: appModel.preferences,
                    initialFilterMemory: applyCourseFilterMemory ? appModel.filterMemory(for: course.id) : nil,
                    onRecordsChanged: {
                        onRecordsChanged()
                        appModel.scheduleDebouncedSync(for: course.id)
                    },
                    onPreferencesChanged: { next in
                        appModel.updatePreferences { $0 = next }
                    },
                    onSessionUpdated: { session in
                        appModel.updateLastSessionCache(course: course.id, session: session)
                    },
                    onFilterMemoryChanged: { mem in
                        if applyCourseFilterMemory {
                            appModel.saveFilterMemory(mem, for: course.id)
                        }
                    }
                )
            }
        }
        .onDisappear {
            if didTrackSession {
                didTrackSession = false
                appModel.leaveQuizSession()
            }
            viewModel?.cancelAutoNext()
            viewModel?.persistLastSession()
            if appModel.isSignedIn {
                let cid = course.id
                Task { await appModel.syncCourseIfSignedIn(cid) }
            }
        }
    }

    @ViewBuilder
    private func sessionBody(_ vm: QuizSessionViewModel) -> some View {
        @Bindable var bindableVM = vm

        VStack(spacing: 0) {
            modePickerBar(vm)
            Divider()

            Group {
                if vm.questions.isEmpty {
                    ContentUnavailableView {
                        Label("当前列表暂无题目", systemImage: "tray")
                    } description: {
                        Text(vm.hasActiveFilter ? "当前筛选（\(vm.filterSummaryText)）未匹配到题目。" : "请返回选择其他章节。")
                    } actions: {
                        HStack(spacing: 12) {
                            if vm.hasActiveFilter {
                                Button("调整筛选") {
                                    showFilterSheet = true
                                }
                                .buttonStyle(.bordered)
                                .buttonBorderShape(.capsule)

                                Button("显示全部题目") {
                                    vm.resetFilters()
                                }
                                .buttonStyle(.borderedProminent)
                                .buttonBorderShape(.capsule)
                                .tint(AppTheme.style(for: course.id).tint)
                            }
                        }
                    }
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 0) {
                            ForEach(vm.questions) { question in
                                QuestionPageView(question: question, viewModel: vm)
                                    .containerRelativeFrame(.horizontal)
                                    .id(question.id)
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .scrollTargetBehavior(.paging)
                    .scrollPosition(id: $bindableVM.activeQuestionID)
                    .onChange(of: vm.activeQuestionID) { _, _ in
                        vm.handleActiveQuestionChanged()
                    }
                    .sensoryFeedback(.selection, trigger: vm.activeQuestionID)
                    .sensoryFeedback(trigger: vm.hapticEvent) { _, newValue in
                        switch newValue {
                        case .correct: .success
                        case .wrong: .error
                        case .selection: .selection
                        case nil: nil
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if course.bilingual {
                    Menu {
                        ForEach(QuestionLanguageMode.allCases) { mode in
                            Button {
                                vm.languageMode = mode
                            } label: {
                                if vm.languageMode == mode {
                                    Label(mode.displayName, systemImage: "checkmark")
                                } else {
                                    Text(mode.displayName)
                                }
                            }
                        }
                    } label: {
                        Text(vm.languageMode.shortLabel)
                            .font(.subheadline.weight(.semibold))
                            .frame(minWidth: 28)
                    }
                    .accessibilityLabel("切换题干语言")
                }

                if vm.currentQuestion != nil {
                    Button {
                        showAITutor = true
                    } label: {
                        Image(systemName: "sparkles")
                    }
                    .accessibilityLabel("打开 AI 助教")
                }

                Button {
                    showFilterSheet = true
                } label: {
                    ZStack(alignment: .topTrailing) {
                        Image(systemName: "line.3.horizontal.decrease")
                        if vm.hasActiveFilter {
                            Circle()
                                .fill(AppTheme.style(for: course.id).tint)
                                .frame(width: 7, height: 7)
                                .offset(x: 4, y: -3)
                        }
                    }
                }
                .accessibilityLabel("题目筛选与作答设置")
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !vm.questions.isEmpty {
                bottomControlBar(vm)
            }
        }
        .sheet(isPresented: $showAnswerSheet) {
            AnswerSheetDrawer(viewModel: vm) {
                showFilterSheet = true
            }
        }
        .sheet(isPresented: $showFilterSheet) {
            QuizFilterSettingsSheet(viewModel: vm)
        }
        .sheet(isPresented: $showAITutor) {
            if let q = vm.currentQuestion {
                AITutorSheet(
                    course: course,
                    question: q,
                    chapterTitle: appModel.chapterTitlesByCourse[course.id]?[q.chapter],
                    record: vm.aiTutorRecord(for: q),
                    isAnswerRevealed: vm.isRevealed(q)
                )
            }
        }
        .sheet(isPresented: $showFeedbackSheet) {
            if let q = vm.currentQuestion {
                QuestionFeedbackSheet(course: course, question: q)
            }
        }
    }

    private func modePickerBar(_ vm: QuizSessionViewModel) -> some View {
        Picker(
            "做题模式",
            selection: Binding(
                get: { vm.sessionMode },
                set: { mode in
                    withAnimation(.snappy(duration: 0.22)) {
                        vm.setSessionMode(mode)
                    }
                }
            )
        ) {
            ForEach(QuizSessionMode.allCases) { mode in
                Text(mode.displayName).tag(mode)
            }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .accessibilityLabel("切换做题模式或背题模式")
    }

    private func bottomControlBar(_ vm: QuizSessionViewModel) -> some View {
        let currentQ = vm.currentQuestion
        let rec = currentQ.map { vm.record(for: $0.id) } ?? StudyRecord()
        let hasNoteOrTags = !rec.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !rec.tags.isEmpty

        return GlassEffectContainer(spacing: 10) {
            HStack(spacing: 8) {
                Button {
                    withAnimation(.smooth(duration: 0.34)) {
                        vm.goPrevious()
                    }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                }
                .disabled(!vm.canGoPrevious)
                .keyboardShortcut(.leftArrow, modifiers: [])
                .nativeGlassPill(interactive: true)
                .accessibilityLabel("上一题")

                HStack(spacing: 4) {
                    Button {
                        showAnswerSheet = true
                    } label: {
                        HStack(spacing: 5) {
                            Text("\(vm.currentIndex + 1) / \(vm.questions.count)")
                                .font(.subheadline.weight(.semibold).monospacedDigit())
                            if vm.hasActiveFilter {
                                Circle()
                                    .fill(AppTheme.style(for: course.id).tint)
                                    .frame(width: 6, height: 6)
                            }
                        }
                        .padding(.horizontal, 12)
                        .frame(height: 44)
                    }
                    .foregroundStyle(.primary)
                    .accessibilityLabel("第 \(vm.currentIndex + 1) 题，共 \(vm.questions.count) 题，打开答题卡")

                    if let q = currentQ {
                        Button {
                            vm.toggleBookmark(for: q)
                        } label: {
                            Image(systemName: rec.bookmarked ? "bookmark.fill" : "bookmark")
                                .foregroundStyle(rec.bookmarked ? Color.orange : .primary)
                                .frame(width: 38, height: 44)
                        }
                        .accessibilityLabel(rec.bookmarked ? "取消收藏" : "收藏本题")

                        NoteTriggerButton(
                            question: q,
                            viewModel: vm,
                            hasContent: hasNoteOrTags,
                            tint: AppTheme.style(for: course.id).tint
                        )

                        Menu {
                            Button {
                                vm.markFuzzy(for: q)
                            } label: {
                                Label(rec.status == "fuzzy" ? "当前已标模糊" : "标为模糊（1 天后复习）", systemImage: "questionmark.circle")
                            }
                            Button {
                                showFeedbackSheet = true
                            } label: {
                                Label("反馈题目与纠错讨论", systemImage: "exclamationmark.bubble")
                            }
                            Button {
                                vm.toggleOutOfScope(for: q)
                            } label: {
                                Label(rec.outOfScope ? "取消超纲标记" : "标记为超纲", systemImage: "eye.slash")
                            }
                            if vm.canRedoInSession(q) {
                                Button {
                                    vm.clearSessionAnswer(for: q)
                                } label: {
                                    Label("本题再做一次", systemImage: "arrow.clockwise")
                                }
                            }
                            Divider()
                            Button(role: .destructive) {
                                vm.resetAnswer(for: q)
                            } label: {
                                Label("重置为未做", systemImage: "arrow.counterclockwise")
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                                .frame(width: 38, height: 44)
                        }
                        .foregroundStyle(.primary)
                        .accessibilityLabel("更多操作")
                    }
                }
                .nativeGlassPill()

                Button {
                    withAnimation(.smooth(duration: 0.34)) {
                        vm.goNext()
                    }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                }
                .disabled(!vm.canGoNext)
                .keyboardShortcut(.rightArrow, modifiers: [])
                .nativeGlassPill(interactive: true)
                .accessibilityLabel("下一题")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
    }
}

private struct NoteTriggerButton: View {
    let question: Question
    let viewModel: QuizSessionViewModel
    let hasContent: Bool
    let tint: Color

    @State private var showNoteSheet = false

    var body: some View {
        Button {
            showNoteSheet = true
        } label: {
            Image(systemName: hasContent ? "note.text" : "square.and.pencil")
                .foregroundStyle(hasContent ? tint : .primary)
                .frame(width: 38, height: 44)
        }
        .accessibilityLabel("笔记与标签")
        .sheet(isPresented: $showNoteSheet) {
            NoteTagSheet(question: question, viewModel: viewModel)
        }
    }
}
