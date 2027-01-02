import MedQuizCore
import SwiftUI

struct QuizFilterSettingsSheet: View {
    enum PanelTab: String, CaseIterable, Identifiable {
        case filter = "题目筛选"
        case settings = "作答与排版"
        var id: String { rawValue }
    }

    let viewModel: QuizSessionViewModel
    @State private var selectedTab: PanelTab = .filter

    private let chipColumns = [GridItem(.adaptive(minimum: 94), spacing: 6)]

    var body: some View {
        VStack(spacing: 0) {
            Picker("面板", selection: $selectedTab) {
                ForEach(PanelTab.allCases) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal, 14)
            .padding(.vertical, 10)

            ClinicalHairline()

            ScrollView {
                switch selectedTab {
                case .filter: filterContent
                case .settings: settingsContent
                }
            }
        }
        .background(ClinicalTheme.railColor)
    }

    private var filterContent: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("匹配 \(viewModel.questions.count.formatted()) / \(viewModel.sourceQuestions.count.formatted()) 题")
                    .font(.system(size: 12.5, weight: .semibold).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                Spacer()
                if viewModel.hasActiveFilter {
                    Button("重置筛选") {
                        viewModel.resetFilters()
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("作答状态")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                ClinicalFlowLayout(spacing: 6) {
                    ForEach(QuestionStatusFilter.allCases) { item in
                        let cnt = viewModel.countForStatus(item)
                        ClinicalChip(
                            title: "\(item.displayName) · \(cnt)",
                            active: viewModel.statusFilter == item
                        ) {
                            viewModel.applyFilters(status: item)
                        }
                    }
                }
            }

            if viewModel.availableTypeFilters.count > 2 {
                ClinicalHairline()
                VStack(alignment: .leading, spacing: 8) {
                    Text("题型")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    ClinicalFlowLayout(spacing: 6) {
                        ForEach(viewModel.availableTypeFilters, id: \.key) { item in
                            ClinicalChip(
                                title: item.label,
                                active: viewModel.typeFilter == item.key
                            ) {
                                viewModel.applyFilters(type: item.key)
                            }
                        }
                    }
                }
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 10) {
                Toggle(
                    "隐藏超纲题",
                    isOn: Binding(
                        get: { viewModel.hideOutOfScope },
                        set: { viewModel.applyFilters(hideOutOfScope: $0) }
                    )
                )
                .font(.system(size: 13))

                Toggle(
                    "随机打乱顺序",
                    isOn: Binding(
                        get: { viewModel.shuffleOrder },
                        set: { viewModel.applyFilters(shuffle: $0) }
                    )
                )
                .font(.system(size: 13))
            }
        }
        .padding(14)
    }

    private var settingsContent: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 10) {
                Toggle(
                    "答对后自动下一题",
                    isOn: Binding(
                        get: { viewModel.preferences.autoNext },
                        set: { val in viewModel.updatePreferences { $0.autoNext = val } }
                    )
                )
                .font(.system(size: 13))

                if viewModel.preferences.autoNext {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("自动切题延迟")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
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
                        .labelsHidden()
                    }
                }
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 6) {
                Text("字号比例")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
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
                .labelsHidden()
            }

            if viewModel.course.bilingual {
                ClinicalHairline()
                VStack(alignment: .leading, spacing: 6) {
                    Text("双语默认显示")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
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
                    .labelsHidden()
                }
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 10) {
                Text("题目排版字体")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)

                HStack {
                    Text("英文字体")
                        .font(.system(size: 12.5))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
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
                    .labelsHidden()
                    .frame(width: 150)
                }

                HStack {
                    Text("中文字体")
                        .font(.system(size: 12.5))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    Spacer()
                    Picker(
                        "中文字体",
                        selection: Binding(
                            get: { viewModel.preferences.chineseFont },
                            set: { val in viewModel.updatePreferences { $0.chineseFont = val } }
                        )
                    ) {
                        ForEach(ChineseFontStyle.allCases) { style in
                            Text(style.displayName).tag(style)
                        }
                    }
                    .labelsHidden()
                    .frame(width: 150)
                }
            }

            ClinicalHairline()

            Toggle(
                "隐藏超纲题",
                isOn: Binding(
                    get: { viewModel.hideOutOfScope },
                    set: { viewModel.applyFilters(hideOutOfScope: $0) }
                )
            )
            .font(.system(size: 13))
        }
        .padding(14)
    }
}
