import MedQuizCore
import SwiftUI

struct QuizSessionView: View {
    let viewModel: QuizSessionViewModel
    let onToggleInspector: (RightInspectorTab) -> Void

    var body: some View {
        VStack(spacing: 0) {
            if viewModel.questions.isEmpty {
                emptyState
            } else if let question = viewModel.currentQuestion {
                QuestionPageView(
                    question: question,
                    viewModel: viewModel,
                    onOpenNotes: { onToggleInspector(.note) }
                )
                .id(question.id)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            if !viewModel.questions.isEmpty {
                MacStudyBar(session: .quiz(viewModel), openTool: onToggleInspector)
            }
        }
        .background(ClinicalTheme.canvasColor)
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "tray")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            Text("当前列表暂无题目")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
            Text(viewModel.hasActiveFilter ? "当前筛选（\(viewModel.filterSummaryText)）未匹配到题目。" : "请返回选择其他章节。")
                .font(.system(size: 13))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            if viewModel.hasActiveFilter {
                HStack(spacing: 10) {
                    Button("调整筛选") {
                        onToggleInspector(.filter)
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .secondary))

                    Button("显示全部题目") {
                        viewModel.resetFilters()
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary))
                }
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
