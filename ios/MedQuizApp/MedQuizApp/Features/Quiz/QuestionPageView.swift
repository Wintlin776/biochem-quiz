import MedQuizCore
import SwiftUI

struct QuestionPageView: View {
    let question: Question
    let viewModel: QuizSessionViewModel

    @State private var zoomImageURL: ZoomableImageItem?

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
        17.5 * CGFloat(viewModel.preferences.fontSizeScale)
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
            VStack(alignment: .leading, spacing: 16) {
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
                    Divider()
                        .padding(.top, 4)
                    explanationSection
                }

                if !record.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !record.tags.isEmpty {
                    Divider()
                        .padding(.top, 2)
                    noteAndTagsSummary
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 14)
            .padding(.bottom, 128)
            .frame(maxWidth: 780, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .sheet(item: $zoomImageURL) { item in
            ZoomableImageSheet(imageURL: item.url, title: item.title)
        }
    }

    private var metadataHeader: some View {
        HStack(spacing: 8) {
            Text(question.subType ?? question.type.uppercased())
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(courseTint.opacity(0.14), in: Capsule())
                .foregroundStyle(courseTint)

            if let num = question.num {
                Text("#\(num)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            if let subtopic = question.subtopic, !subtopic.isEmpty {
                Text(subtopic)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer()

            if let page = question.page {
                Text("P.\(page)")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.tertiary)
            }

            if record.outOfScope {
                Text("超纲")
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Color.secondary.opacity(0.16), in: Capsule())
                    .foregroundStyle(.secondary)
            }

            if record.status != "unseen" {
                statusBadge
            }
        }
    }

    private var statusBadge: some View {
        let (text, color): (String, Color) = switch record.status {
        case "correct", "mastered": ("已掌握", AppTheme.correctColor)
        case "wrong", "unmastered": ("待巩固", AppTheme.wrongColor)
        case "fuzzy": ("模糊", AppTheme.fuzzyColor)
        default: ("", .secondary)
        }
        return Text(text)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(color.opacity(0.14), in: Capsule())
            .foregroundStyle(color)
    }

    private func groupPromptBanner(_ prompt: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Capsule(style: .continuous)
                .fill(courseTint)
                .frame(width: 3)
            VStack(alignment: .leading, spacing: 4) {
                Text("共用备选答案")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(courseTint)
                RichContentView(prompt, fontSize: max(13.5, baseFontSize - 2.5), textColor: .secondary)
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
                    fontSize: showChinese ? max(15, baseFontSize - 1.5) : baseFontSize,
                    textColor: showChinese ? .secondary : .primary,
                    script: .english
                )
            }
            if question.answerRecovered == true {
                Text("答案经核定整理")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.top, 2)
        .padding(.bottom, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func imagesSection(_ images: [String]) -> some View {
        VStack(spacing: 10) {
            ForEach(images, id: \.self) { rel in
                if let url = viewModel.resolveAssetURL(rel), let uiImage = UIImage(contentsOfFile: url.path) {
                    Button {
                        zoomImageURL = ZoomableImageItem(url: url, title: question.id)
                    } label: {
                        VStack(spacing: 6) {
                            Image(uiImage: uiImage)
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 240)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            Text("点击放大 / 双指缩放")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var singleChoiceOptions: some View {
        let revealed = viewModel.isRevealed(question)
        let interactive = viewModel.canInteractWithOptions(question)
        let chosen = viewModel.displayedChoiceString(for: question).uppercased()
        let correct = (question.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        return VStack(spacing: 10) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isChosen = revealed && !chosen.isEmpty && chosen == key
                let isCorrectKey = revealed && correct == key
                let stateColor: Color = isCorrectKey
                    ? AppTheme.correctColor
                    : (isChosen && !isCorrectKey ? AppTheme.wrongColor : courseTint)
                let showHighlight = isCorrectKey || isChosen

                Button {
                    guard interactive else { return }
                    viewModel.selectSingleChoice(key, for: question)
                } label: {
                    HStack(alignment: .center, spacing: 12) {
                        ZStack {
                            Circle()
                                .fill(showHighlight ? stateColor.opacity(0.18) : Color(.tertiarySystemBackground))
                                .frame(width: 30, height: 30)
                            if isCorrectKey {
                                Image(systemName: "checkmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.correctColor)
                            } else if isChosen && !isCorrectKey {
                                Image(systemName: "xmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.wrongColor)
                            } else {
                                Text(key)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.primary)
                            }
                        }

                        VStack(alignment: .leading, spacing: 3) {
                            if showChinese || question.optionsEn?[key] == nil {
                                RichContentView(question.options?[key] ?? "", fontSize: max(15, baseFontSize - 1.5))
                            }
                            if showEnglish, let enText = question.optionsEn?[key], !enText.isEmpty {
                                RichContentView(
                                    enText,
                                    fontSize: showChinese ? max(13.5, baseFontSize - 2.5) : max(15, baseFontSize - 1.5),
                                    textColor: showChinese ? .secondary : .primary,
                                    script: .english
                                )
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .background(
                        showHighlight ? stateColor.opacity(0.10) : Color(.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(showHighlight ? stateColor.opacity(0.6) : Color(.separator).opacity(0.22), lineWidth: showHighlight ? 1.5 : 0.6)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var multiChoiceOptions: some View {
        let revealed = viewModel.isRevealed(question)
        let interactive = viewModel.canInteractWithOptions(question)
        let pending = viewModel.multiSelections(for: question.id)
        let chosenStr = viewModel.displayedChoiceString(for: question).uppercased()
        let hasSubmittedChoice = !chosenStr.isEmpty
        let chosenSet = Set(chosenStr.map(String.init))
        let correctSet = Set(QuizEngine.normalizeMultiAnswer(question.answer ?? "").map(String.init))

        return VStack(spacing: 10) {
            ForEach(question.sortedOptionKeys, id: \.self) { key in
                let isSelectedPending = interactive && pending.contains(key)
                let isChosen = revealed && hasSubmittedChoice && chosenSet.contains(key)
                let isCorrectKey = revealed && correctSet.contains(key)
                let isMissed = revealed && hasSubmittedChoice && isCorrectKey && !isChosen
                let isWrongChosen = revealed && hasSubmittedChoice && isChosen && !isCorrectKey

                let highlightColor: Color = {
                    if isCorrectKey { return AppTheme.correctColor }
                    if isWrongChosen { return AppTheme.wrongColor }
                    if isSelectedPending { return courseTint }
                    return .clear
                }()
                let highlighted = isCorrectKey || isWrongChosen || isSelectedPending

                Button {
                    guard interactive else { return }
                    viewModel.toggleMultiChoice(key, for: question)
                } label: {
                    HStack(alignment: .center, spacing: 12) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(highlighted ? highlightColor.opacity(0.2) : Color(.tertiarySystemBackground))
                                .frame(width: 30, height: 30)
                            if isCorrectKey && !isMissed {
                                Image(systemName: "checkmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.correctColor)
                            } else if isWrongChosen {
                                Image(systemName: "xmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(AppTheme.wrongColor)
                            } else if isMissed {
                                Text(key)
                                    .font(.subheadline.weight(.bold))
                                    .foregroundStyle(AppTheme.correctColor)
                            } else {
                                Text(key)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(isSelectedPending ? courseTint : .primary)
                            }
                        }

                        VStack(alignment: .leading, spacing: 3) {
                            if showChinese || question.optionsEn?[key] == nil {
                                RichContentView(question.options?[key] ?? "", fontSize: max(15, baseFontSize - 1.5))
                            }
                            if showEnglish, let enText = question.optionsEn?[key], !enText.isEmpty {
                                RichContentView(
                                    enText,
                                    fontSize: showChinese ? max(13.5, baseFontSize - 2.5) : max(15, baseFontSize - 1.5),
                                    textColor: showChinese ? .secondary : .primary,
                                    script: .english
                                )
                            }
                        }
                        Spacer(minLength: 0)
                        if isMissed {
                            Text("漏选")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(AppTheme.correctColor)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .background(
                        highlighted ? highlightColor.opacity(0.10) : Color(.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(highlighted ? highlightColor.opacity(0.6) : Color(.separator).opacity(0.22), lineWidth: highlighted ? 1.5 : 0.6)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }

            if interactive {
                Button {
                    viewModel.submitMultiChoice(for: question)
                } label: {
                    Text(pending.isEmpty ? "请选择多个选项" : "提交答案（\(QuizEngine.normalizeMultiAnswer(pending.joined()))）")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(courseTint)
                .disabled(pending.isEmpty)
                .padding(.top, 4)
            }
        }
    }

    private var subjectiveSection: some View {
        let revealed = viewModel.isRevealed(question)
        let activeGrade = viewModel.activeSubjectiveGradeStatus(for: question)
        return VStack(alignment: .leading, spacing: 12) {
            if !revealed {
                Button {
                    withAnimation(.snappy(duration: 0.22)) {
                        viewModel.revealSubjective(for: question)
                    }
                } label: {
                    Text("查看参考答案与解析")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(courseTint)
            } else {
                Divider()
                    .padding(.top, 2)
                explanationSection

                HStack(spacing: 10) {
                    selfGradeButton("未掌握", color: AppTheme.wrongColor, active: activeGrade == "unmastered") {
                        viewModel.gradeSubjective(.unmastered, for: question)
                    }
                    selfGradeButton("模糊", color: AppTheme.fuzzyColor, active: activeGrade == "fuzzy") {
                        viewModel.gradeSubjective(.fuzzy, for: question)
                    }
                    selfGradeButton("已掌握", color: AppTheme.correctColor, active: activeGrade == "mastered") {
                        viewModel.gradeSubjective(.mastered, for: question)
                    }
                }
            }
        }
    }

    private func selfGradeButton(_ title: String, color: Color, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(active ? color : color.opacity(0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .foregroundStyle(active ? .white : color)
        }
        .buttonStyle(.plain)
    }

    private var explanationSection: some View {
        let answerText = question.answer ?? ""
        let explanationText = question.explanation ?? ""
        let reviewNote = QuizEngine.formatRelativeReview(record: record, examDate: viewModel.preferences.examDate)

        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center) {
                Text("参考答案")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(courseTint)
                Spacer()
                if kind != .subjective {
                    Text(answerText)
                        .font(.subheadline.weight(.bold).monospaced())
                        .foregroundStyle(AppTheme.correctColor)
                }
            }

            if kind == .subjective {
                RichContentView(answerText, fontSize: max(15, baseFontSize - 1.5))
                if showEnglish, let answerEn = question.answerEn, !answerEn.isEmpty {
                    RichContentView(answerEn, fontSize: max(14, baseFontSize - 2.5), textColor: .secondary, script: .english)
                }
            }

            if !explanationText.isEmpty {
                Text("解析")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .padding(.top, 4)
                RichContentView(explanationText, fontSize: max(14.5, baseFontSize - 2))
            }

            if showEnglish, let expEn = question.explanationEn, !expEn.isEmpty {
                RichContentView(expEn, fontSize: max(14, baseFontSize - 2.5), textColor: .secondary, script: .english)
            }

            if !reviewNote.isEmpty {
                Text(reviewNote)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.top, 2)
            }
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var noteAndTagsSummary: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !record.tags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(record.tags, id: \.self) { tag in
                            Text(tag)
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(courseTint.opacity(0.12), in: Capsule())
                                .foregroundStyle(courseTint)
                        }
                    }
                }
            }
            if !record.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(record.note)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
            }
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
