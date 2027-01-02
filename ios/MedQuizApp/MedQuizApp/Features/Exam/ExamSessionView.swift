import MedQuizCore
import SwiftUI

struct ExamSessionView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel

    let course: CourseIndexEntry
    let chapters: [ChapterInfo]
    let questions: [Question]
    let scopeLabel: String
    let selectedTypes: [String]
    let blueprint: ExamBlueprint
    let initialRecords: [String: StudyRecord]
    let onFinished: () -> Void

    @State private var viewModel: ExamSessionViewModel?
    @State private var showLeaveConfirm = false
    @State private var showSubmitConfirm = false
    @State private var showAnswerSheet = false

    var body: some View {
        NavigationStack {
            Group {
                if let vm = viewModel {
                    examBody(vm)
                } else {
                    ProgressView()
                }
            }
            .background(Color(.systemBackground))
        }
        .onAppear {
            if viewModel == nil {
                let vm = ExamSessionViewModel(
                    course: course,
                    chapters: chapters,
                    questions: questions,
                    scopeLabel: scopeLabel,
                    selectedTypes: selectedTypes,
                    blueprint: blueprint,
                    existingRecords: initialRecords,
                    preferences: appModel.preferences,
                    repository: appModel.repository,
                    database: appModel.database,
                    onPersisted: {
                        onFinished()
                        appModel.scheduleDebouncedSync(for: course.id)
                    }
                )
                viewModel = vm
                vm.startTimer()
            }
        }
        .onDisappear {
            viewModel?.stopTimers()
        }
    }

    @ViewBuilder
    private func examBody(_ vm: ExamSessionViewModel) -> some View {
        @Bindable var bindableVM = vm

        Group {
            if vm.displayedQuestions.isEmpty {
                ContentUnavailableView {
                    Label("当前复盘筛选无题目", systemImage: "checkmark.circle")
                } actions: {
                    Button("查看全部题目") {
                        vm.applyReviewFilter(.all)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(AppTheme.style(for: course.id).tint)
                }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: 0) {
                        ForEach(vm.displayedQuestions) { q in
                            ExamQuestionPage(question: q, viewModel: vm)
                                .containerRelativeFrame(.horizontal)
                                .id(q.id)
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
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("退出") {
                    if vm.isSubmitted {
                        dismiss()
                    } else {
                        showLeaveConfirm = true
                    }
                }
            }
            ToolbarItem(placement: .principal) {
                Text(vm.isSubmitted ? "试卷复盘" : vm.timerText)
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(vm.isTimerLow && !vm.isSubmitted ? AppTheme.wrongColor : .primary)
            }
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
                    }
                }

                if vm.isSubmitted {
                    Button("成绩单") {
                        vm.showResultSheet = true
                    }
                    .fontWeight(.semibold)
                } else {
                    Button("交卷") {
                        showSubmitConfirm = true
                    }
                    .fontWeight(.semibold)
                    .foregroundStyle(AppTheme.style(for: course.id).tint)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !vm.displayedQuestions.isEmpty {
                bottomBar(vm)
            }
        }
        .alert("放弃本次模拟？", isPresented: $showLeaveConfirm) {
            Button("继续作答", role: .cancel) {}
            Button("直接交卷") {
                Task { await vm.submitExam() }
            }
            Button("放弃并退出", role: .destructive) {
                vm.stopTimers()
                dismiss()
            }
        } message: {
            Text("当前已作答 \(vm.answeredCount) / \(vm.allExamQuestions.count) 题，放弃后本次答卷不会计入记录。")
        }
        .alert("确认交卷？", isPresented: $showSubmitConfirm) {
            Button("继续检查", role: .cancel) {}
            Button("确认交卷") {
                Task { await vm.submitExam() }
            }
        } message: {
            if vm.unansweredCount > 0 {
                Text("还有 \(vm.unansweredCount) 题未作答，确认现在交卷并评分吗？")
            } else {
                Text("全部 \(vm.allExamQuestions.count) 题已作答，交卷后立即生成成绩单。")
            }
        }
        .sheet(isPresented: $showAnswerSheet) {
            ExamAnswerSheet(viewModel: vm)
        }
        .sheet(isPresented: $bindableVM.showResultSheet) {
            if let report = vm.report {
                NavigationStack {
                    ExamResultView(
                        course: course,
                        report: report,
                        scopeLabel: vm.scopeLabel,
                        onReviewAll: {
                            vm.applyReviewFilter(.all)
                            vm.showResultSheet = false
                        },
                        onReviewMissed: report.missedIDs.isEmpty ? nil : {
                            vm.applyReviewFilter(.missed)
                            vm.showResultSheet = false
                        },
                        onRetakeMissed: makeMissedRetake(vm: vm, missedIDs: report.missedIDs)
                    )
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("完成") { vm.showResultSheet = false }
                        }
                    }
                }
            }
        }
    }

    private func makeMissedRetake(vm: ExamSessionViewModel, missedIDs: [String]) -> (() -> Void)? {
        let qMap = Dictionary(uniqueKeysWithValues: vm.allExamQuestions.map { ($0.id, $0) })
        let missedQs = missedIDs.compactMap { qMap[$0] }
        guard !missedQs.isEmpty else { return nil }
        return {
            vm.stopTimers()
            vm.showResultSheet = false
            let nextVM = ExamSessionViewModel(
                course: course,
                chapters: chapters,
                questions: missedQs,
                scopeLabel: "错题重测",
                selectedTypes: Array(Set(missedQs.compactMap(\.subType))),
                blueprint: blueprint,
                existingRecords: vm.existingRecords,
                preferences: appModel.preferences,
                repository: appModel.repository,
                database: appModel.database,
                onPersisted: {
                    onFinished()
                    appModel.scheduleDebouncedSync(for: course.id)
                }
            )
            viewModel = nextVM
            nextVM.startTimer()
        }
    }

    private func bottomBar(_ vm: ExamSessionViewModel) -> some View {
        let currentQ = vm.currentQuestion
        let flagged = currentQ.map { vm.flaggedIDs.contains($0.id) } ?? false

        return GlassEffectContainer(spacing: 10) {
            HStack(spacing: 8) {
                Button {
                    withAnimation(.snappy(duration: 0.25)) { vm.goPrevious() }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                }
                .disabled(!vm.canGoPrevious)
                .keyboardShortcut(.leftArrow, modifiers: [])
                .nativeGlassPill(interactive: true)

                HStack(spacing: 6) {
                    Button {
                        showAnswerSheet = true
                    } label: {
                        Text("\(vm.currentIndex + 1) / \(vm.displayedQuestions.count)")
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                            .padding(.horizontal, 12)
                            .frame(height: 44)
                    }
                    .foregroundStyle(.primary)

                    if let q = currentQ {
                        Button {
                            vm.toggleFlag(for: q)
                        } label: {
                            Image(systemName: flagged ? "flag.fill" : "flag")
                                .foregroundStyle(flagged ? Color.orange : .primary)
                                .frame(width: 40, height: 44)
                        }
                        .accessibilityLabel(flagged ? "取消标记" : "标记待查")
                    }
                }
                .nativeGlassPill()

                Button {
                    withAnimation(.snappy(duration: 0.25)) { vm.goNext() }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                }
                .disabled(!vm.canGoNext)
                .keyboardShortcut(.rightArrow, modifiers: [])
                .nativeGlassPill(interactive: true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
    }
}

private struct ExamQuestionPage: View {
    let question: Question
    let viewModel: ExamSessionViewModel

    @State private var zoomItem: ZoomableImageItem?

    private var kind: QuestionKind { QuizEngine.kind(for: question) }
    private var tint: Color { AppTheme.style(for: viewModel.course.id).tint }
    private var baseFontSize: CGFloat { 17.5 * CGFloat(viewModel.preferences.fontSizeScale) }
    private var revealed: Bool { viewModel.isRevealed(question) }
    private var hasEn: Bool { !(question.stemEn ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var showZh: Bool { viewModel.languageMode == .zh || viewModel.languageMode == .bilingual || !hasEn }
    private var showEn: Bool { hasEn && (viewModel.languageMode == .en || viewModel.languageMode == .bilingual) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 8) {
                    Text(question.subType ?? question.type.uppercased())
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(tint.opacity(0.14), in: Capsule())
                        .foregroundStyle(tint)
                    Text("第 \(question.chapter) 章")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Spacer()
                    if viewModel.flaggedIDs.contains(question.id) {
                        Label("已标记", systemImage: "flag.fill")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.orange)
                    }
                }

                if let groupPrompt = question.groupPrompt, !groupPrompt.isEmpty {
                    HStack(alignment: .top, spacing: 10) {
                        Capsule(style: .continuous)
                            .fill(tint)
                            .frame(width: 3)
                        RichContentView(groupPrompt, fontSize: max(13.5, baseFontSize - 2.5), textColor: .secondary)
                    }
                }

                VStack(alignment: .leading, spacing: 10) {
                    if showZh {
                        RichContentView(question.stem, fontSize: baseFontSize)
                    }
                    if showEn, let stemEn = question.stemEn {
                        RichContentView(stemEn, fontSize: showZh ? max(15, baseFontSize - 1.5) : baseFontSize, textColor: showZh ? .secondary : .primary, script: .english)
                    }
                }

                if let images = question.images, !images.isEmpty {
                    ForEach(images, id: \.self) { rel in
                        if let url = viewModel.resolveAssetURL(rel), let img = UIImage(contentsOfFile: url.path) {
                            Button {
                                zoomItem = ZoomableImageItem(url: url, title: question.id)
                            } label: {
                                Image(uiImage: img)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(maxHeight: 240)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                switch kind {
                case .singleChoice:
                    singleOptions
                case .multiChoice:
                    multiOptions
                case .subjective:
                    subjectiveArea
                }

                if revealed && kind != .subjective {
                    Divider()
                    explanationBlock
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 14)
            .padding(.bottom, 128)
            .frame(maxWidth: 780, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .sheet(item: $zoomItem) { item in
            ZoomableImageSheet(imageURL: item.url, title: item.title)
        }
    }

    private var singleOptions: some View {
        let chosen = (viewModel.answers[question.id] ?? "").uppercased()
        let correct = (question.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        return VStack(spacing: 10) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelected = chosen == key
                let isCorrectKey = revealed && correct == key
                let isWrongChosen = revealed && isSelected && !isCorrectKey
                let highlight: Color = {
                    if isCorrectKey { return AppTheme.correctColor }
                    if isWrongChosen { return AppTheme.wrongColor }
                    if !revealed && isSelected { return tint }
                    return .clear
                }()
                let highlighted = isCorrectKey || isWrongChosen || (!revealed && isSelected)

                Button {
                    viewModel.selectSingleChoice(key, for: question)
                } label: {
                    HStack(alignment: .center, spacing: 12) {
                        ZStack {
                            Circle()
                                .fill(highlighted ? highlight.opacity(0.18) : Color(.tertiarySystemBackground))
                                .frame(width: 30, height: 30)
                            if isCorrectKey {
                                Image(systemName: "checkmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.correctColor)
                            } else if isWrongChosen {
                                Image(systemName: "xmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.wrongColor)
                            } else {
                                Text(key)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(highlighted ? highlight : .primary)
                            }
                        }

                        VStack(alignment: .leading, spacing: 3) {
                            if showZh || question.optionsEn?[key] == nil {
                                RichContentView(question.options?[key] ?? "", fontSize: max(15, baseFontSize - 1.5))
                            }
                            if showEn, let en = question.optionsEn?[key], !en.isEmpty {
                                RichContentView(en, fontSize: showZh ? max(13.5, baseFontSize - 2.5) : max(15, baseFontSize - 1.5), textColor: showZh ? .secondary : .primary, script: .english)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .background(
                        highlighted ? highlight.opacity(0.10) : Color(.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(highlighted ? highlight.opacity(0.6) : Color(.separator).opacity(0.22), lineWidth: highlighted ? 1.5 : 0.6)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var multiOptions: some View {
        let pending = viewModel.multiSelections[question.id] ?? []
        let chosenSet = Set(QuizEngine.normalizeMultiAnswer(viewModel.answers[question.id] ?? "").map(String.init))
        let correctSet = Set(QuizEngine.normalizeMultiAnswer(question.answer ?? "").map(String.init))

        return VStack(spacing: 10) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelected = revealed ? chosenSet.contains(key) : pending.contains(key)
                let isCorrectKey = revealed && correctSet.contains(key)
                let isWrongChosen = revealed && isSelected && !isCorrectKey
                let highlight: Color = {
                    if isCorrectKey { return AppTheme.correctColor }
                    if isWrongChosen { return AppTheme.wrongColor }
                    if !revealed && isSelected { return tint }
                    return .clear
                }()
                let highlighted = isCorrectKey || isWrongChosen || (!revealed && isSelected)

                Button {
                    viewModel.toggleMultiChoice(key, for: question)
                } label: {
                    HStack(alignment: .center, spacing: 12) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(highlighted ? highlight.opacity(0.18) : Color(.tertiarySystemBackground))
                                .frame(width: 30, height: 30)
                            if isCorrectKey && isSelected {
                                Image(systemName: "checkmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.correctColor)
                            } else if isWrongChosen {
                                Image(systemName: "xmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.wrongColor)
                            } else {
                                Text(key)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(highlighted ? highlight : .primary)
                            }
                        }

                        VStack(alignment: .leading, spacing: 3) {
                            if showZh || question.optionsEn?[key] == nil {
                                RichContentView(question.options?[key] ?? "", fontSize: max(15, baseFontSize - 1.5))
                            }
                            if showEn, let en = question.optionsEn?[key], !en.isEmpty {
                                RichContentView(en, fontSize: showZh ? max(13.5, baseFontSize - 2.5) : max(15, baseFontSize - 1.5), textColor: showZh ? .secondary : .primary, script: .english)
                            }
                        }
                        Spacer(minLength: 0)
                        if revealed && isCorrectKey && !isSelected {
                            Text("漏选")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(AppTheme.correctColor)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .background(
                        highlighted ? highlight.opacity(0.10) : Color(.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(highlighted ? highlight.opacity(0.6) : Color(.separator).opacity(0.22), lineWidth: highlighted ? 1.5 : 0.6)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }

            if viewModel.isInstantCheck && !revealed {
                Button {
                    viewModel.checkMultiChoiceInstant(for: question)
                } label: {
                    Text(pending.isEmpty ? "请选择多个选项" : "核对本题（\(QuizEngine.normalizeMultiAnswer(pending.joined()))）")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(tint)
                .disabled(pending.isEmpty)
            }
        }
    }

    private var subjectiveArea: some View {
        let grade = viewModel.selfGrades[question.id]
        return VStack(alignment: .leading, spacing: 12) {
            if !revealed {
                if viewModel.isInstantCheck {
                    Button {
                        viewModel.revealSubjectiveInstant(for: question)
                    } label: {
                        Text("显示参考答案并自评")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(tint)
                } else {
                    Text("本题为主观题，交卷后可对照参考答案自评并自动重算得分。")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .padding(.vertical, 8)
                }
            } else {
                Divider()
                explanationBlock
                HStack(spacing: 10) {
                    gradeButton("未掌握", color: AppTheme.wrongColor, active: grade == .unmastered) {
                        viewModel.setSelfGrade(.unmastered, for: question)
                    }
                    gradeButton("模糊", color: AppTheme.fuzzyColor, active: grade == .fuzzy) {
                        viewModel.setSelfGrade(.fuzzy, for: question)
                    }
                    gradeButton("已掌握", color: AppTheme.correctColor, active: grade == .mastered) {
                        viewModel.setSelfGrade(.mastered, for: question)
                    }
                }
            }
        }
    }

    private func gradeButton(_ title: String, color: Color, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(active ? color : color.opacity(0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .foregroundStyle(active ? .white : color)
        }
        .buttonStyle(.plain)
    }

    private var explanationBlock: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("参考答案")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(tint)
                Spacer()
                if kind != .subjective {
                    Text(question.answer ?? "")
                        .font(.subheadline.weight(.bold).monospaced())
                        .foregroundStyle(AppTheme.correctColor)
                }
            }
            if kind == .subjective {
                RichContentView(question.answer ?? "", fontSize: max(15, baseFontSize - 1.5))
                if showEn, let answerEn = question.answerEn, !answerEn.isEmpty {
                    RichContentView(answerEn, fontSize: max(14, baseFontSize - 2.5), textColor: .secondary, script: .english)
                }
            }
            if let exp = question.explanation, !exp.isEmpty {
                Text("解析")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .padding(.top, 2)
                RichContentView(exp, fontSize: max(14.5, baseFontSize - 2))
            }
            if showEn, let expEn = question.explanationEn, !expEn.isEmpty {
                RichContentView(expEn, fontSize: max(14, baseFontSize - 2.5), textColor: .secondary, script: .english)
            }
        }
        .padding(.vertical, 4)
    }
}

private struct ExamAnswerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let viewModel: ExamSessionViewModel

    private let cols = Array(repeating: GridItem(.flexible(), spacing: 10), count: 5)

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if viewModel.isSubmitted {
                    Picker(
                        "筛选",
                        selection: Binding(
                            get: { viewModel.reviewFilter },
                            set: { viewModel.applyReviewFilter($0) }
                        )
                    ) {
                        ForEach(ExamSessionViewModel.ReviewFilter.allCases) { f in
                            Text(f.rawValue).tag(f)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    Divider()
                }

                ScrollView {
                    LazyVGrid(columns: cols, spacing: 10) {
                        ForEach(Array(viewModel.displayedQuestions.enumerated()), id: \.element.id) { index, q in
                            let isCurrent = q.id == viewModel.activeQuestionID
                            let flagged = viewModel.flaggedIDs.contains(q.id)
                            let color = cellColor(for: q)
                            Button {
                                viewModel.jumpTo(questionID: q.id)
                                dismiss()
                            } label: {
                                ZStack(alignment: .topTrailing) {
                                    Text("\(index + 1)")
                                        .font(.subheadline.weight(.semibold).monospacedDigit())
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(color.opacity(color == Color(.tertiarySystemGroupedBackground) ? 1 : 0.16), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                        .foregroundStyle(color == Color(.tertiarySystemGroupedBackground) ? .primary : color)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                .stroke(isCurrent ? AppTheme.style(for: viewModel.course.id).tint : .clear, lineWidth: 2)
                                        )
                                    if flagged {
                                        Circle()
                                            .fill(Color.orange)
                                            .frame(width: 7, height: 7)
                                            .offset(x: -5, y: 5)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(16)
                }
            }
            .navigationTitle("答题卡（\(viewModel.answeredCount)/\(viewModel.allExamQuestions.count)）")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func cellColor(for q: Question) -> Color {
        if viewModel.isSubmitted || viewModel.isRevealed(q) {
            return switch ExamEngine.classifyItem(question: q, answers: viewModel.answers, selfGrades: viewModel.selfGrades) {
            case .correct: AppTheme.correctColor
            case .wrong: AppTheme.wrongColor
            case .fuzzy: AppTheme.fuzzyColor
            case .pending: .indigo
            case .blank: Color(.tertiarySystemGroupedBackground)
            }
        }
        let answered: Bool = QuizEngine.kind(for: q) == .subjective
            ? viewModel.selfGrades[q.id] != nil
            : !(viewModel.answers[q.id] ?? "").isEmpty
        return answered ? AppTheme.style(for: viewModel.course.id).tint : Color(.tertiarySystemGroupedBackground)
    }
}
