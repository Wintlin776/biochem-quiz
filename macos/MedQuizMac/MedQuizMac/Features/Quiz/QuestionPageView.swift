import AppKit
import MedQuizCore
import SwiftUI

struct QuestionPageView: View {
    let question: Question
    let viewModel: QuizSessionViewModel
    var onOpenNotes: () -> Void = {}

    @State private var zoomImageURL: ZoomableImageItem?
    @State private var hoveredKey: String?
    @State private var copiedStem = false

    private var record: StudyRecord {
        viewModel.record(for: question.id)
    }

    private var kind: QuestionKind {
        QuizEngine.kind(for: question)
    }

    private var courseTint: Color {
        AppTheme.style(for: viewModel.course.id).tint
    }

    private var baseFontSize: CGFloat {
        16 * CGFloat(viewModel.preferences.fontSizeScale)
    }

    private var showChinese: Bool {
        viewModel.languageMode == .zh || viewModel.languageMode == .bilingual || !hasEnglishStem
    }

    private var showEnglish: Bool {
        hasEnglishStem && (viewModel.languageMode == .en || viewModel.languageMode == .bilingual)
    }

    private var hasEnglishStem: Bool {
        !(question.stemEn ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 18) {
                    metadataHeader

                    if let groupPrompt = question.groupPrompt, !groupPrompt.isEmpty {
                        groupPromptBanner(groupPrompt)
                    }

                    stemSection

                    if let images = question.images, !images.isEmpty {
                        imagesSection(images)
                    }

                    switch kind {
                    case .singleChoice:
                        singleChoiceOptions
                    case .multiChoice:
                        multiChoiceOptions
                    case .subjective:
                        subjectiveSection
                    }

                    if viewModel.isRevealed(question) && kind != .subjective {
                        ClinicalHairline()
                            .padding(.top, 6)
                        explanationSection
                    }

                    if !record.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !record.tags.isEmpty {
                        ClinicalHairline()
                            .padding(.top, 4)
                        noteAndTagsSummary
                    }
                }
                .frame(maxWidth: ClinicalTheme.readingMaxWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 24)
        }
        .background(ClinicalTheme.canvasColor)
        .sheet(item: $zoomImageURL) { item in
            ZoomableImageSheet(imageURL: item.url, title: item.title)
        }
    }

    private var metadataHeader: some View {
        HStack(spacing: 8) {
            Text(question.subType ?? question.type.uppercased())
                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                .foregroundStyle(courseTint)

            if let subtopic = question.subtopic, !subtopic.isEmpty {
                Text(subtopic)
                    .font(.system(size: 12))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    .lineLimit(1)
            }

            if question.answerRecovered == true {
                Image(systemName: "checkmark.seal")
                    .font(.system(size: 11.5))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    .help("答案经核定整理")
                    .accessibilityLabel("答案经核定整理")
            }

            Spacer()

            if let page = question.page {
                Text("P.\(page)")
                    .font(.system(size: 11.5).monospacedDigit())
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            }

            if record.outOfScope {
                Text("超纲")
                    .font(.system(size: 11, weight: .medium))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            }

            if record.status != "unseen" && !(kind == .subjective && viewModel.isRevealed(question)) {
                statusBadge
            }

            Button {
                copyStem()
            } label: {
                Image(systemName: copiedStem ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(copiedStem ? ClinicalTheme.correctColor : ClinicalTheme.inkTertiaryColor)
                    .frame(width: 26, height: 26)
            }
            .buttonStyle(.plain)
            .help(copiedStem ? "已复制题干" : (question.num.map { "复制题干 (#\($0))" } ?? "复制题干"))
            .accessibilityLabel("复制题干")
        }
    }

    private func copyStem() {
        let plain = QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse(question.stem))
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(plain, forType: .string)
        copiedStem = true
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            copiedStem = false
        }
    }

    private var statusBadge: some View {
        let (text, color): (String, Color) = switch record.status {
        case "correct", "mastered": ("已掌握", ClinicalTheme.correctColor)
        case "wrong", "unmastered": ("未掌握", ClinicalTheme.wrongColor)
        case "fuzzy": ("模糊", ClinicalTheme.fuzzyColor)
        default: ("", ClinicalTheme.inkSecondaryColor)
        }
        return Text(text)
            .font(.system(size: 11, weight: .semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 2.5)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .foregroundStyle(color)
    }

    private func groupPromptBanner(_ prompt: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Rectangle()
                .fill(courseTint)
                .frame(width: 2.5)
            VStack(alignment: .leading, spacing: 4) {
                Text("共用备选答案")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(courseTint)
                RichContentView(prompt, fontSize: max(13.5, baseFontSize - 2), textColor: ClinicalTheme.inkSecondaryColor)
            }
        }
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var stemSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            if showChinese {
                RichContentView(question.stem, fontSize: baseFontSize)
            }
            if showEnglish, let stemEn = question.stemEn {
                RichContentView(
                    stemEn,
                    fontSize: showChinese ? max(14, baseFontSize - 1.5) : baseFontSize,
                    textColor: showChinese ? ClinicalTheme.inkSecondaryColor : ClinicalTheme.inkPrimaryColor,
                    script: .english
                )
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func imagesSection(_ images: [String]) -> some View {
        VStack(spacing: 10) {
            ForEach(images, id: \.self) { rel in
                if let url = viewModel.resolveAssetURL(rel), let img = QuizImage(contentsOfFile: url.path) {
                    Button {
                        zoomImageURL = ZoomableImageItem(url: url, title: question.id)
                    } label: {
                        VStack(spacing: 6) {
                            Image(quizImage: img)
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 260)
                                .padding(10)
                                .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .stroke(ClinicalTheme.hairlineColor.opacity(0.6), lineWidth: 0.5)
                                )
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.plain)
                    .help("点击查看大图")
                }
            }
        }
    }

    private var singleChoiceOptions: some View {
        let answered = viewModel.isAnswered(question)
        let chosen = viewModel.selectedChoiceString(for: question).uppercased()
        let correct = (question.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        return VStack(spacing: 4) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isChosen = answered && chosen == key
                let isCorrectKey = answered && correct == key
                let isWrongChosen = isChosen && !isCorrectKey
                let highlighted = isCorrectKey || isWrongChosen
                let stateColor: Color = isCorrectKey
                    ? ClinicalTheme.correctColor
                    : (isWrongChosen ? ClinicalTheme.wrongColor : ClinicalTheme.accentColor)
                let isHover = !answered && hoveredKey == key

                optionRail(
                    key: key,
                    active: highlighted,
                    stateColor: stateColor,
                    symbol: isCorrectKey ? "checkmark" : (isWrongChosen ? "xmark" : nil),
                    isHovering: isHover,
                    trailingTag: nil
                ) {
                    guard !answered else { return }
                    viewModel.selectSingleChoice(key, for: question)
                }
                .onHover { hovering in
                    if hovering { hoveredKey = key } else if hoveredKey == key { hoveredKey = nil }
                }
            }
        }
    }

    private var multiChoiceOptions: some View {
        let answered = viewModel.isAnswered(question)
        let pending = viewModel.multiSelections[question.id] ?? []
        let chosenSet = Set(viewModel.selectedChoiceString(for: question).uppercased().map(String.init))
        let correctSet = Set(QuizEngine.normalizeMultiAnswer(question.answer ?? "").map(String.init))

        return VStack(spacing: 4) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelectedPending = !answered && pending.contains(key)
                let isChosen = answered && chosenSet.contains(key)
                let isCorrectKey = answered && correctSet.contains(key)
                let isMissed = answered && isCorrectKey && !isChosen
                let isWrongChosen = answered && isChosen && !isCorrectKey

                let highlightColor: Color = {
                    if isCorrectKey { return ClinicalTheme.correctColor }
                    if isWrongChosen { return ClinicalTheme.wrongColor }
                    if isSelectedPending { return ClinicalTheme.accentColor }
                    return ClinicalTheme.accentColor
                }()
                let highlighted = isCorrectKey || isWrongChosen || isSelectedPending
                let isHover = !answered && hoveredKey == key

                optionRail(
                    key: key,
                    active: highlighted,
                    stateColor: highlightColor,
                    symbol: (isCorrectKey && !isMissed) ? "checkmark" : (isWrongChosen ? "xmark" : nil),
                    isHovering: isHover,
                    trailingTag: isMissed ? "漏选" : nil
                ) {
                    viewModel.toggleMultiChoice(key, for: question)
                }
                .onHover { hovering in
                    if hovering { hoveredKey = key } else if hoveredKey == key { hoveredKey = nil }
                }
            }

            if !answered {
                HStack(spacing: 12) {
                    Button {
                        viewModel.submitMultiChoice(for: question)
                    } label: {
                        HStack(spacing: 6) {
                            Text(pending.isEmpty ? "请选择多个选项" : "提交答案（\(QuizEngine.normalizeMultiAnswer(pending.joined()))）")
                            if !pending.isEmpty {
                                Text("↵")
                                    .font(.system(size: 11, design: .monospaced))
                                    .opacity(0.8)
                            }
                        }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary))
                    .disabled(pending.isEmpty)

                    Spacer()
                }
                .padding(.top, 6)
            }
        }
    }

    private func optionRail(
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
                    if showChinese || question.optionsEn?[key] == nil {
                        RichContentView(question.options?[key] ?? "", fontSize: max(14, baseFontSize - 1))
                    }
                    if showEnglish, let enText = question.optionsEn?[key], !enText.isEmpty {
                        RichContentView(
                            enText,
                            fontSize: showChinese ? max(12.5, baseFontSize - 2.5) : max(14, baseFontSize - 1),
                            textColor: showChinese ? ClinicalTheme.inkSecondaryColor : ClinicalTheme.inkPrimaryColor,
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

    private var subjectiveSection: some View {
        let revealed = viewModel.isRevealed(question)
        return VStack(alignment: .leading, spacing: 14) {
            if !revealed {
                HStack {
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            viewModel.revealSubjective(for: question)
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text("查看参考答案与解析")
                            Text("↵")
                                .font(.system(size: 11, design: .monospaced))
                                .opacity(0.8)
                        }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary))
                    Spacer()
                }
            } else {
                ClinicalHairline()
                explanationSection

                HStack(spacing: 8) {
                    selfGradeButton("未掌握", keyHint: "1", color: ClinicalTheme.wrongColor, active: record.status == "unmastered" || record.status == "wrong") {
                        viewModel.gradeSubjective(.unmastered, for: question)
                    }
                    selfGradeButton("模糊", keyHint: "2", color: ClinicalTheme.fuzzyColor, active: record.status == "fuzzy") {
                        viewModel.gradeSubjective(.fuzzy, for: question)
                    }
                    selfGradeButton("已掌握", keyHint: "3", color: ClinicalTheme.correctColor, active: record.status == "mastered" || record.status == "correct") {
                        viewModel.gradeSubjective(.mastered, for: question)
                    }
                }
                .padding(.top, 4)
            }
        }
    }

    private func selfGradeButton(_ title: String, keyHint: String, color: Color, active: Bool, action: @escaping () -> Void) -> some View {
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

    private var explanationSection: some View {
        let answerText = question.answer ?? ""
        let explanationText = question.explanation ?? ""
        let reviewNote = QuizEngine.formatRelativeReview(record: record, examDate: viewModel.preferences.examDate)

        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 8) {
                Text("参考答案")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                if kind != .subjective {
                    Text(answerText)
                        .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(ClinicalTheme.correctColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .foregroundStyle(ClinicalTheme.correctColor)
                }
                Spacer()
                if !reviewNote.isEmpty {
                    Text(reviewNote)
                        .font(.system(size: 11.5).monospacedDigit())
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                }
            }

            if kind == .subjective {
                RichContentView(answerText, fontSize: max(14.5, baseFontSize - 1))
                if showEnglish, let answerEn = question.answerEn, !answerEn.isEmpty {
                    RichContentView(answerEn, fontSize: max(13.5, baseFontSize - 2), textColor: ClinicalTheme.inkSecondaryColor, script: .english)
                }
            }

            if !explanationText.isEmpty {
                Text("解析")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    .padding(.top, 4)
                RichContentView(explanationText, fontSize: max(14, baseFontSize - 1.5))
            }

            if showEnglish, let expEn = question.explanationEn, !expEn.isEmpty {
                RichContentView(expEn, fontSize: max(13, baseFontSize - 2.5), textColor: ClinicalTheme.inkSecondaryColor, script: .english)
            }
        }
        .padding(.top, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var noteAndTagsSummary: some View {
        Button(action: onOpenNotes) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "note.text")
                        .font(.system(size: 11.5))
                        .foregroundStyle(ClinicalTheme.accentColor)
                    if !record.tags.isEmpty {
                        HStack(spacing: 5) {
                            ForEach(record.tags, id: \.self) { tag in
                                Text(tag)
                                    .font(.system(size: 11, weight: .medium))
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(ClinicalTheme.accentSoftColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    .foregroundStyle(ClinicalTheme.accentColor)
                            }
                        }
                    }
                    Spacer()
                    Image(systemName: "pencil")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                }

                if !record.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(record.note)
                        .font(.system(size: 13))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        .multilineTextAlignment(.leading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("编辑笔记与标签 (N)")
        .accessibilityLabel("编辑笔记与标签")
    }
}
