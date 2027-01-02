import MedQuizCore
import SwiftUI

@MainActor
enum MacStudySession {
    case quiz(QuizSessionViewModel)
    case exam(ExamSessionViewModel)

    var questions: [Question] {
        switch self {
        case .quiz(let vm): vm.questions
        case .exam(let vm): vm.displayedQuestions
        }
    }

    var currentID: String? {
        switch self {
        case .quiz(let vm): vm.activeQuestionID
        case .exam(let vm): vm.activeQuestionID
        }
    }

    var index: Int {
        switch self {
        case .quiz(let vm): vm.currentIndex
        case .exam(let vm): vm.currentIndex
        }
    }

    func jump(_ id: String) {
        switch self {
        case .quiz(let vm): vm.jumpTo(questionID: id)
        case .exam(let vm): vm.jumpTo(questionID: id)
        }
    }

    func marker(_ q: Question) -> (color: Color?, marked: Bool) {
        switch self {
        case .quiz(let vm):
            let record = vm.record(for: q.id)
            let color: Color? = switch record.status {
            case "correct", "mastered": ClinicalTheme.correctColor
            case "wrong", "unmastered": ClinicalTheme.wrongColor
            case "fuzzy": ClinicalTheme.fuzzyColor
            default: nil
            }
            return (color, record.bookmarked)
        case .exam(let vm):
            let marked = vm.flaggedIDs.contains(q.id)
            if vm.isSubmitted || vm.isRevealed(q) {
                let color: Color? = switch ExamEngine.classifyItem(question: q, answers: vm.answers, selfGrades: vm.selfGrades) {
                case .correct: ClinicalTheme.correctColor
                case .wrong: ClinicalTheme.wrongColor
                case .fuzzy: ClinicalTheme.fuzzyColor
                case .pending: ClinicalTheme.accentColor
                case .blank: nil
                }
                return (color, marked)
            }
            let answered = vm.selfGrades[q.id] != nil || !(vm.answers[q.id] ?? "").isEmpty
            return (answered ? ClinicalTheme.accentColor : nil, marked)
        }
    }
}

struct MacAnswerSheetView: View {
    let session: MacStudySession

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if case .exam(let vm) = session {
                VStack(alignment: .leading, spacing: 8) {
                    if vm.isSubmitted {
                        Picker("复盘筛选", selection: Binding(get: { vm.reviewFilter }, set: vm.applyReviewFilter)) {
                            ForEach(ExamSessionViewModel.ReviewFilter.allCases) { Text($0.rawValue).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    } else {
                        Text("已答 \(vm.answeredCount) / \(session.questions.count)  ·  待查 \(vm.flaggedIDs.count)")
                            .font(.system(size: 12).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)

                ClinicalHairline()
            }

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 38), spacing: 6)], spacing: 6) {
                        ForEach(session.questions.indices, id: \.self) { index in
                            let question = session.questions[index]
                            let marker = session.marker(question)
                            let current = question.id == session.currentID
                            Button {
                                session.jump(question.id)
                            } label: {
                                Text("\(index + 1)")
                                    .font(.system(size: 12, weight: current ? .bold : .medium, design: .monospaced))
                                    .foregroundStyle(current ? ClinicalTheme.onPrimaryBtnColor : (marker.color ?? ClinicalTheme.inkPrimaryColor))
                                    .frame(maxWidth: .infinity, minHeight: 34)
                                    .background(
                                        current
                                            ? ClinicalTheme.primaryBtnColor
                                            : (marker.color?.opacity(0.14) ?? ClinicalTheme.paperColor),
                                        in: RoundedRectangle(cornerRadius: ClinicalTheme.keycapRadius, style: .continuous)
                                    )
                                    .overlay(alignment: .topTrailing) {
                                        if marker.marked {
                                            Image(systemName: isExam ? "flag.fill" : "bookmark.fill")
                                                .font(.system(size: 6.5, weight: .bold))
                                                .foregroundStyle(current ? ClinicalTheme.onPrimaryBtnColor : ClinicalTheme.bookmarkColor)
                                                .padding(3)
                                        }
                                    }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("第 \(index + 1) 题")
                            .accessibilityAddTraits(current ? .isSelected : [])
                            .id(question.id)
                        }
                    }
                    .padding(14)
                }
                .onChange(of: session.currentID, initial: true) { _, id in
                    if let id { proxy.scrollTo(id) }
                }
            }

            ClinicalHairline()

            // Compact legend distinguishing bookmark/flag shape from semantic dots
            HStack(spacing: 12) {
                legendDot("已掌握", ClinicalTheme.correctColor)
                legendDot("错题", ClinicalTheme.wrongColor)
                legendDot("模糊", ClinicalTheme.fuzzyColor)
                HStack(spacing: 4) {
                    Image(systemName: isExam ? "flag.fill" : "bookmark.fill")
                        .font(.system(size: 8.5, weight: .semibold))
                        .foregroundStyle(ClinicalTheme.bookmarkColor)
                    Text(isExam ? "待查" : "收藏")
                        .font(.system(size: 11))
                        .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(ClinicalTheme.railColor)
    }

    private var isExam: Bool {
        if case .exam = session { return true }
        return false
    }

    private func legendDot(_ label: String, _ color: Color) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
        }
    }
}

struct MacStudyBar: View {
    let session: MacStudySession
    var openTool: (RightInspectorTab) -> Void = { _ in }

    var body: some View {
        let q = session.questions[safeIndex: session.index]
        let record: StudyRecord? = {
            if case .quiz(let vm) = session, let q { return vm.record(for: q.id) }
            return nil
        }()
        StudyControls(
            session: session,
            marked: q.map { session.marker($0).marked } ?? false,
            hasNote: record.map { !$0.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !$0.tags.isEmpty } ?? false,
            fuzzy: record?.status == "fuzzy",
            canGoBack: session.index > 0,
            canGoForward: session.index + 1 < session.questions.count,
            openTool: openTool
        )
        .frame(height: ClinicalTheme.footerBarHeight)
        .background(ClinicalTheme.canvasColor)
        .overlay(alignment: .top) { ClinicalHairline() }
    }
}

private extension Array {
    subscript(safeIndex index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
