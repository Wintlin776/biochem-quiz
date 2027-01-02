import MedQuizCore
import SwiftUI

/// Pure answer-grid sheet opened from the bottom bar `1 / N` pill.
struct AnswerSheetDrawer: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel
    let viewModel: QuizSessionViewModel
    let onOpenFilter: (() -> Void)?

    private let gridColumns = Array(repeating: GridItem(.flexible(), spacing: 10), count: 5)

    init(viewModel: QuizSessionViewModel, onOpenFilter: (() -> Void)? = nil) {
        self.viewModel = viewModel
        self.onOpenFilter = onOpenFilter
    }

    private var courseTint: Color {
        AppTheme.style(for: viewModel.course.id).tint
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    legendRow

                    if viewModel.hasActiveFilter {
                        HStack(spacing: 8) {
                            Image(systemName: "line.3.horizontal.decrease.circle.fill")
                                .foregroundStyle(courseTint)
                                .font(.footnote)
                            Text("已筛选：\(viewModel.filterSummaryText) · \(viewModel.questions.count.formatted()) 题")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Spacer()
                            if let onOpenFilter {
                                Button("调整") {
                                    dismiss()
                                    onOpenFilter()
                                }
                                .buttonStyle(.borderless)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(courseTint)
                            }
                            Button("重置") {
                                viewModel.resetFilters()
                            }
                            .buttonStyle(.borderless)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                    }

                    if viewModel.questions.isEmpty {
                        VStack(spacing: 12) {
                            Text("当前筛选条件下暂无题目")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            Button("清除筛选") {
                                viewModel.resetFilters()
                            }
                            .buttonStyle(.borderedProminent)
                            .buttonBorderShape(.capsule)
                            .tint(courseTint)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                    } else {
                        LazyVGrid(columns: gridColumns, spacing: 10) {
                            ForEach(Array(viewModel.questions.enumerated()), id: \.element.id) { index, q in
                                let rec = viewModel.record(for: q.id)
                                let isCurrent = q.id == viewModel.activeQuestionID
                                let bg = cellColor(for: rec)
                                Button {
                                    viewModel.jumpTo(questionID: q.id)
                                    dismiss()
                                } label: {
                                    ZStack(alignment: .topTrailing) {
                                        Text("\(index + 1)")
                                            .font(.subheadline.weight(.semibold).monospacedDigit())
                                            .frame(maxWidth: .infinity, minHeight: 44)
                                            .background(
                                                bg.opacity(rec.status == "unseen" ? 1 : 0.16),
                                                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            )
                                            .foregroundStyle(rec.status == "unseen" ? .primary : bg)
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                    .stroke(isCurrent ? courseTint : Color.clear, lineWidth: 2)
                                            )
                                        if rec.bookmarked {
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
                    }
                }
                .padding(16)
            }
            .navigationTitle("答题卡")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }

    private var legendRow: some View {
        HStack(spacing: 14) {
            legendItem("已掌握", color: AppTheme.correctColor)
            legendItem("错题", color: AppTheme.wrongColor)
            legendItem("模糊", color: AppTheme.fuzzyColor)
            legendItem("收藏", color: .orange)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }

    private func legendItem(_ title: String, color: Color) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(title)
        }
    }

    private func cellColor(for rec: StudyRecord) -> Color {
        switch rec.status {
        case "correct", "mastered": AppTheme.correctColor
        case "wrong", "unmastered": AppTheme.wrongColor
        case "fuzzy": AppTheme.fuzzyColor
        default: Color(.tertiarySystemGroupedBackground)
        }
    }
}

/// Dedicated bottom sheet opened from the single top-right filter button (`题目筛选 | 作答设置`).
struct QuizFilterSettingsSheet: View {
    enum PanelTab: String, CaseIterable, Identifiable {
        case filter = "题目筛选"
        case settings = "作答设置"
        var id: String { rawValue }
    }

    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel
    let viewModel: QuizSessionViewModel
    @State private var selectedTab: PanelTab = .filter

    private let chipColumns = [GridItem(.adaptive(minimum: 94), spacing: 8)]

    private var courseTint: Color {
        AppTheme.style(for: viewModel.course.id).tint
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("面板", selection: $selectedTab) {
                    ForEach(PanelTab.allCases) { tab in
                        Text(tab.rawValue).tag(tab)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 12)

                Divider()

                ScrollView {
                    switch selectedTab {
                    case .filter:
                        filterContent
                    case .settings:
                        settingsContent
                    }
                }
            }
            .navigationTitle(selectedTab.rawValue)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }

    private var filterContent: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text("匹配 \(viewModel.questions.count.formatted()) / \(viewModel.sourceQuestions.count.formatted()) 题")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                Spacer()
                if viewModel.hasActiveFilter {
                    Button("重置筛选") {
                        viewModel.resetFilters()
                    }
                    .buttonStyle(.borderless)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(courseTint)
                }
            }

            VStack(alignment: .leading, spacing: 10) {
                Text("作答状态")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                LazyVGrid(columns: chipColumns, alignment: .leading, spacing: 8) {
                    ForEach(QuestionStatusFilter.allCases) { item in
                        let cnt = viewModel.countForStatus(item)
                        filterPill(
                            title: "\(item.displayName) · \(cnt)",
                            selected: viewModel.statusFilter == item
                        ) {
                            viewModel.applyFilters(status: item)
                        }
                    }
                }
            }

            if viewModel.availableTypeFilters.count > 2 {
                Divider()
                VStack(alignment: .leading, spacing: 10) {
                    Text("题型")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    LazyVGrid(columns: chipColumns, alignment: .leading, spacing: 8) {
                        ForEach(viewModel.availableTypeFilters, id: \.key) { item in
                            filterPill(
                                title: item.label,
                                selected: viewModel.typeFilter == item.key
                            ) {
                                viewModel.applyFilters(type: item.key)
                            }
                        }
                    }
                }
            }

            Divider()

            VStack(spacing: 14) {
                Toggle(
                    "隐藏超纲题",
                    isOn: Binding(
                        get: { viewModel.hideOutOfScope },
                        set: { viewModel.applyFilters(hideOutOfScope: $0) }
                    )
                )

                Toggle(
                    "随机打乱顺序",
                    isOn: Binding(
                        get: { viewModel.shuffleOrder },
                        set: { viewModel.applyFilters(shuffle: $0) }
                    )
                )
            }
            .tint(courseTint)
        }
        .padding(16)
    }

    private var settingsContent: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 12) {
                Toggle(
                    "答对后自动下一题",
                    isOn: Binding(
                        get: { viewModel.preferences.autoNext },
                        set: { val in viewModel.updatePreferences { $0.autoNext = val } }
                    )
                )
                .tint(courseTint)

                if viewModel.preferences.autoNext {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("自动切题延迟")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Picker(
                            "跳题延迟",
                            selection: Binding(
                                get: { viewModel.preferences.autoNextDelayMs },
                                set: { val in viewModel.updatePreferences { $0.autoNextDelayMs = val } }
                            )
                        ) {
                            Text("快 0.4s").tag(400)
                            Text("标准 0.65s").tag(650)
                            Text("慢 1.0s").tag(1000)
                        }
                        .pickerStyle(.segmented)
                    }
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                Text("字号比例")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Picker(
                    "字号比例",
                    selection: Binding(
                        get: { viewModel.preferences.fontSizeScale },
                        set: { val in viewModel.updatePreferences { $0.fontSizeScale = val } }
                    )
                ) {
                    Text("紧凑").tag(0.92)
                    Text("标准").tag(1.0)
                    Text("偏大").tag(1.12)
                    Text("大字").tag(1.24)
                }
                .pickerStyle(.segmented)
            }

            Divider()

            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("英文字体")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Picker(
                        "英文字体",
                        selection: Binding(
                            get: { viewModel.preferences.englishFont },
                            set: { val in viewModel.updatePreferences { $0.englishFont = val } }
                        )
                    ) {
                        ForEach(EnglishFontStyle.allCases) { style in
                            Text(style.displayName).tag(style)
                        }
                    }
                    .pickerStyle(.menu)
                    .tint(courseTint)
                }

                VStack(alignment: .leading, spacing: 8) {
                    Text("中文字体")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Picker(
                        "中文字体",
                        selection: Binding(
                            get: { viewModel.preferences.chineseFont },
                            set: { val in viewModel.updatePreferences { $0.chineseFont = val } }
                        )
                    ) {
                        ForEach(ChineseFontStyle.allCases) { style in
                            Text(style.shortLabel).tag(style)
                        }
                    }
                    .pickerStyle(.segmented)

                    if viewModel.preferences.chineseFont != .system,
                       let state = appModel.fontDownloader.states[viewModel.preferences.chineseFont] {
                        switch state {
                        case .downloading(let pct):
                            HStack(spacing: 6) {
                                ProgressView()
                                    .scaleEffect(0.75)
                                Text("正在按需下载 \(viewModel.preferences.chineseFont.displayName)（\(Int(pct.rounded()))%）…")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        case .failed(let message):
                            HStack(spacing: 8) {
                                Text(message)
                                    .font(.caption2)
                                    .foregroundStyle(AppTheme.fuzzyColor)
                                Spacer()
                                Button("重试") {
                                    appModel.fontDownloader.ensureAvailable(viewModel.preferences.chineseFont)
                                }
                                .buttonStyle(.borderless)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(courseTint)
                            }
                        case .ready, .notInstalled:
                            EmptyView()
                        }
                    }
                }
            }

            if viewModel.course.bilingual {
                Divider()
                VStack(alignment: .leading, spacing: 8) {
                    Text("双语默认显示")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Picker(
                        "双语显示",
                        selection: Binding(
                            get: { viewModel.languageMode },
                            set: { mode in
                                viewModel.languageMode = mode
                                viewModel.updatePreferences { $0.languageMode = mode }
                            }
                        )
                    ) {
                        Text("中文").tag(QuestionLanguageMode.zh)
                        Text("English").tag(QuestionLanguageMode.en)
                        Text("双语").tag(QuestionLanguageMode.bilingual)
                    }
                    .pickerStyle(.segmented)
                }
            }

            Divider()

            Toggle(
                "隐藏超纲题",
                isOn: Binding(
                    get: { viewModel.hideOutOfScope },
                    set: { viewModel.applyFilters(hideOutOfScope: $0) }
                )
            )
            .tint(courseTint)
        }
        .padding(16)
    }

    private func filterPill(title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(selected ? .semibold : .regular).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .frame(maxWidth: .infinity, minHeight: 36)
                .padding(.horizontal, 8)
                .background(
                    selected ? courseTint.opacity(0.16) : Color(.tertiarySystemGroupedBackground),
                    in: Capsule()
                )
                .foregroundStyle(selected ? courseTint : .primary)
        }
        .buttonStyle(.plain)
    }
}
