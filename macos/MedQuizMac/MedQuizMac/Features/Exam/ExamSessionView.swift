import MedQuizCore
import SwiftUI

struct ExamSessionView: View {
    let viewModel: ExamSessionViewModel
    let onSubmitted: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            if viewModel.displayedQuestions.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "checkmark.circle")
                        .font(.system(size: 28, weight: .light))
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    Text("当前复盘筛选无题目")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    Button("查看全部题目") {
                        viewModel.applyReviewFilter(.all)
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let question = viewModel.currentQuestion {
                ExamQuestionPage(question: question, viewModel: viewModel)
                    .id(question.id)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            if !viewModel.displayedQuestions.isEmpty {
                MacStudyBar(session: .exam(viewModel))
            }
        }
        .background(ClinicalTheme.canvasColor)
        .onChange(of: viewModel.isSubmitted) { _, submitted in
            if submitted { onSubmitted() }
        }
    }
}

private struct ExamQuestionPage: View {
    let question: Question
    let viewModel: ExamSessionViewModel

    @State private var zoomItem: ZoomableImageItem?
    @State private var hoveredKey: String?

    private var kind: QuestionKind { QuizEngine.kind(for: question) }
    private var tint: Color { AppTheme.style(for: viewModel.course.id).tint }
    private var baseFontSize: CGFloat { 16 * CGFloat(viewModel.preferences.fontSizeScale) }
    private var revealed: Bool { viewModel.isRevealed(question) }
    private var hasEn: Bool { !(question.stemEn ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var showZh: Bool { viewModel.languageMode == .zh || viewModel.languageMode == .bilingual || !hasEn }
    private var showEn: Bool { hasEn && (viewModel.languageMode == .en || viewModel.languageMode == .bilingual) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(spacing: 8) {
                        Text(question.subType ?? question.type.uppercased())
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                            .foregroundStyle(tint)
                        Text("第 \(question.chapter) 章")
                            .font(.system(size: 12).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                        Spacer()
                        if viewModel.flaggedIDs.contains(question.id) {
                            Label("已标记待查", systemImage: "flag.fill")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(ClinicalTheme.bookmarkColor)
                        }
                    }

                    if let groupPrompt = question.groupPrompt, !groupPrompt.isEmpty {
                        HStack(alignment: .top, spacing: 10) {
                            Rectangle().fill(tint).frame(width: 2.5)
                            RichContentView(groupPrompt, fontSize: max(13.5, baseFontSize - 2), textColor: ClinicalTheme.inkSecondaryColor)
                        }
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        if showZh { RichContentView(question.stem, fontSize: baseFontSize) }
                        if showEn, let stemEn = question.stemEn {
                            RichContentView(
                                stemEn,
                                fontSize: showZh ? max(14, baseFontSize - 1.5) : baseFontSize,
                                textColor: showZh ? ClinicalTheme.inkSecondaryColor : ClinicalTheme.inkPrimaryColor,
                                script: .english
                            )
                        }
                    }

                    if let images = question.images, !images.isEmpty {
                        ForEach(images, id: \.self) { rel in
                            if let url = viewModel.resolveAssetURL(rel), let img = QuizImage(contentsOfFile: url.path) {
                                Button {
                                    zoomItem = ZoomableImageItem(url: url, title: question.id)
                                } label: {
                                    VStack(spacing: 6) {
                                        Image(quizImage: img)
                                            .resizable()
                                            .scaledToFit()
                                            .frame(maxHeight: 260)
                                            .padding(10)
                                            .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.6), lineWidth: 0.5))
                                    }
                                    .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.plain)
                                .help("点击查看大图")
                            }
                        }
                    }

                    switch kind {
                    case .singleChoice: singleOptions
                    case .multiChoice: multiOptions
                    case .subjective: subjectiveArea
                    }

                    if revealed && kind != .subjective {
                        ClinicalHairline()
                            .padding(.top, 6)
                        explanationBlock
                    }
                }
                .frame(maxWidth: ClinicalTheme.readingMaxWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 24)
        }
        .background(ClinicalTheme.canvasColor)
        .sheet(item: $zoomItem) { item in
            ZoomableImageSheet(imageURL: item.url, title: item.title)
        }
    }

    private var singleOptions: some View {
        let chosen = (viewModel.answers[question.id] ?? "").uppercased()
        let correct = (question.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        return VStack(spacing: 4) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelected = chosen == key
                let isCorrectKey = revealed && correct == key
                let isWrongChosen = revealed && isSelected && !isCorrectKey
                let highlight: Color = {
                    if isCorrectKey { return ClinicalTheme.correctColor }
                    if isWrongChosen { return ClinicalTheme.wrongColor }
                    return ClinicalTheme.accentColor
                }()
                let highlighted = isCorrectKey || isWrongChosen || (!revealed && isSelected)
                let isHover = !revealed && hoveredKey == key

                examOptionRail(
                    key: key,
                    active: highlighted,
                    stateColor: highlight,
                    symbol: isCorrectKey ? "checkmark" : (isWrongChosen ? "xmark" : nil),
                    isHovering: isHover,
                    trailingTag: nil
                ) {
                    viewModel.selectSingleChoice(key, for: question)
                }
                .onHover { h in if h { hoveredKey = key } else if hoveredKey == key { hoveredKey = nil } }
            }
        }
    }

    private var multiOptions: some View {
        let pending = viewModel.multiSelections[question.id] ?? []
        let chosenSet = Set(QuizEngine.normalizeMultiAnswer(viewModel.answers[question.id] ?? "").map(String.init))
        let correctSet = Set(QuizEngine.normalizeMultiAnswer(question.answer ?? "").map(String.init))

        return VStack(spacing: 4) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelected = revealed ? chosenSet.contains(key) : pending.contains(key)
                let isCorrectKey = revealed && correctSet.contains(key)
                let isWrongChosen = revealed && isSelected && !isCorrectKey
                let highlight: Color = {
                    if isCorrectKey { return ClinicalTheme.correctColor }
                    if isWrongChosen { return ClinicalTheme.wrongColor }
                    return ClinicalTheme.accentColor
                }()
                let highlighted = isCorrectKey || isWrongChosen || (!revealed && isSelected)
                let isHover = !revealed && hoveredKey == key

                examOptionRail(
                    key: key,
                    active: highlighted,
                    stateColor: highlight,
                    symbol: (isCorrectKey && isSelected) ? "checkmark" : (isWrongChosen ? "xmark" : nil),
                    isHovering: isHover,
                    trailingTag: (revealed && isCorrectKey && !isSelected) ? "漏选" : nil
                ) {
                    viewModel.toggleMultiChoice(key, for: question)
                }
                .onHover { h in if h { hoveredKey = key } else if hoveredKey == key { hoveredKey = nil } }
            }

            if viewModel.isInstantCheck && !revealed {
                HStack {
                    Button(pending.isEmpty ? "请选择多个选项" : "核对本题（\(QuizEngine.normalizeMultiAnswer(pending.joined()))）") {
                        viewModel.checkMultiChoiceInstant(for: question)
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary))
                    .disabled(pending.isEmpty)
                    Spacer()
                }
                .padding(.top, 4)
            }
        }
    }

    private func examOptionRail(
        key: String,
        active: Bool,
        stateColor: Color,
        symbol: String?,
        isHovering: Bool,
        trailingTag: String?,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                KeycapBadge(text: key, size: 24, active: active, tint: stateColor, symbol: symbol)
                VStack(alignment: .leading, spacing: 3) {
                    if showZh || question.optionsEn?[key] == nil {
                        RichContentView(question.options?[key] ?? "", fontSize: max(14, baseFontSize - 1))
                    }
                    if showEn, let en = question.optionsEn?[key], !en.isEmpty {
                        RichContentView(
                            en,
                            fontSize: showZh ? max(12.5, baseFontSize - 2.5) : max(14, baseFontSize - 1),
                            textColor: showZh ? ClinicalTheme.inkSecondaryColor : ClinicalTheme.inkPrimaryColor,
                            script: .english
                        )
                    }
                }
                Spacer(minLength: 0)
                if let trailingTag {
                    Text(trailingTag)
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(ClinicalTheme.correctColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .foregroundStyle(ClinicalTheme.correctColor)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            .background(
                active ? stateColor.opacity(0.09) : (isHovering ? ClinicalTheme.hoverColor : .clear),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(active ? stateColor.opacity(0.38) : .clear, lineWidth: 1.0)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var subjectiveArea: some View {
        let grade = viewModel.selfGrades[question.id]
        return VStack(alignment: .leading, spacing: 12) {
            if !revealed {
                if viewModel.isInstantCheck {
                    HStack {
                        Button("显示参考答案并自评") {
                            viewModel.revealSubjectiveInstant(for: question)
                        }
                        .buttonStyle(ClinicalButtonStyle(variant: .primary))
                        Spacer()
                    }
                } else {
                    Text("本题为主观题，交卷后可对照参考答案自评并自动重算得分。")
                        .font(.system(size: 13))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                }
            } else {
                ClinicalHairline()
                explanationBlock
                HStack(spacing: 8) {
                    gradeButton("未掌握", keyHint: "1", color: ClinicalTheme.wrongColor, active: grade == .unmastered) {
                        viewModel.setSelfGrade(.unmastered, for: question)
                    }
                    gradeButton("模糊", keyHint: "2", color: ClinicalTheme.fuzzyColor, active: grade == .fuzzy) {
                        viewModel.setSelfGrade(.fuzzy, for: question)
                    }
                    gradeButton("已掌握", keyHint: "3", color: ClinicalTheme.correctColor, active: grade == .mastered) {
                        viewModel.setSelfGrade(.mastered, for: question)
                    }
                }
            }
        }
    }

    private func gradeButton(_ title: String, keyHint: String, color: Color, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if active {
                    Image(systemName: "checkmark")
                        .font(.system(size: 10.5, weight: .bold))
                }
                Text(title)
                    .font(.system(size: 13, weight: active ? .semibold : .medium))
            }
            .frame(maxWidth: .infinity, minHeight: 36)
            .background(active ? color.opacity(0.16) : color.opacity(0.07), in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous)
                    .stroke(active ? color.opacity(0.55) : .clear, lineWidth: 1.0)
            )
            .foregroundStyle(color)
        }
        .buttonStyle(.plain)
        .help("\(title) (\(keyHint))")
    }

    private var explanationBlock: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("参考答案")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                if kind != .subjective {
                    Text(question.answer ?? "")
                        .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(ClinicalTheme.correctColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .foregroundStyle(ClinicalTheme.correctColor)
                }
                Spacer()
            }
            if kind == .subjective {
                RichContentView(question.answer ?? "", fontSize: max(14.5, baseFontSize - 1))
            }
            if let exp = question.explanation, !exp.isEmpty {
                Text("解析")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    .padding(.top, 2)
                RichContentView(exp, fontSize: max(14, baseFontSize - 1.5))
            }
            if showEn, let expEn = question.explanationEn, !expEn.isEmpty {
                RichContentView(expEn, fontSize: max(13, baseFontSize - 2.5), textColor: ClinicalTheme.inkSecondaryColor, script: .english)
            }
        }
        .padding(.top, 2)
    }
}
