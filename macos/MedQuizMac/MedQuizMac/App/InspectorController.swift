import AppKit
import MedQuizCore
import SwiftUI

@MainActor
final class InspectorController: NSViewController {
    var onClose: (() -> Void)?
    var onSelectTab: ((RightInspectorTab) -> Void)?

    private let model: AppModel
    private let headerBar = DraggableChromeView()
    private let headerLine = NSView()
    private let titleLabel = NSTextField.desktop("", size: 13, weight: .semibold, color: ClinicalTheme.railInkPrimary)
    private let tabStack = NSStackView()
    private var tabButtons: [RightInspectorTab: FlatHoverButton] = [:]
    private let closeButton = FlatHoverButton(
        style: .railGhost,
        symbol: "xmark",
        pointSize: 11,
        weight: .semibold,
        accessibilityDescription: "收起检查器"
    )
    private let contentArea = NSView()
    private var currentHost: NSViewController?
    private var activeTabs: [RightInspectorTab] = []
    private var selectedTab: RightInspectorTab?

    init(model: AppModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = ThemedSurfaceView(surface: .rail)

        headerBar.wantsLayer = true
        headerBar.onDoubleClick = { [weak self] in self?.view.window?.performZoom(nil) }
        headerBar.onAppearanceChanged = { [weak self] in self?.applyChromeColors() }
        headerLine.wantsLayer = true

        tabStack.orientation = .horizontal
        tabStack.alignment = .centerY
        tabStack.spacing = 3

        closeButton.target = self
        closeButton.action = #selector(closeClicked)
        closeButton.toolTip = "收起右侧检查器 (Esc)"

        for sub in [titleLabel, tabStack, closeButton, headerLine] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            headerBar.addSubview(sub)
        }
        for sub in [headerBar, contentArea] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(sub)
        }

        NSLayoutConstraint.activate([
            headerBar.topAnchor.constraint(equalTo: view.topAnchor),
            headerBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerBar.heightAnchor.constraint(equalToConstant: ClinicalTheme.headerHeight),

            titleLabel.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor, constant: 14),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: closeButton.leadingAnchor, constant: -8),
            titleLabel.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),

            tabStack.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor, constant: 10),
            tabStack.trailingAnchor.constraint(lessThanOrEqualTo: closeButton.leadingAnchor, constant: -8),
            tabStack.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),

            closeButton.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor, constant: -10),
            closeButton.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),
            closeButton.widthAnchor.constraint(equalToConstant: 26),
            closeButton.heightAnchor.constraint(equalToConstant: 26),

            headerLine.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor),
            headerLine.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor),
            headerLine.bottomAnchor.constraint(equalTo: headerBar.bottomAnchor),
            headerLine.heightAnchor.constraint(equalToConstant: 0.5),

            contentArea.topAnchor.constraint(equalTo: headerBar.bottomAnchor),
            contentArea.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            contentArea.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            contentArea.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        applyChromeColors()
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        applyChromeColors()
    }

    private func applyChromeColors() {
        let app = view.effectiveAppearance
        headerBar.layer?.backgroundColor = ClinicalTheme.railBg.resolvedCGColor(for: app)
        headerLine.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
        titleLabel.textColor = ClinicalTheme.railInkPrimary.resolvedNSColor(for: app)
        closeButton.updateAppearance()
        refreshTabStyles()
    }

    private func configureTabs(_ tabs: [RightInspectorTab], active: RightInspectorTab) {
        selectedTab = active
        if tabs != activeTabs {
            activeTabs = tabs
            for v in tabStack.arrangedSubviews {
                tabStack.removeArrangedSubview(v)
                v.removeFromSuperview()
            }
            tabButtons.removeAll()

            for tab in tabs {
                let useTitle = tabs.count <= 2
                let btn = FlatHoverButton(
                    style: .railGhost,
                    title: useTitle ? tab.shortTitle : "",
                    symbol: tab.symbol,
                    pointSize: 12,
                    weight: .medium,
                    accessibilityDescription: tab.title
                )
                btn.labelFont = .systemFont(ofSize: 12, weight: .medium)
                btn.horizontalPadding = 8
                btn.cornerRadius = ClinicalTheme.controlRadius
                btn.toolTip = tooltip(for: tab)
                btn.identifier = .init(tab.rawValue)
                btn.target = self
                btn.action = #selector(tabClicked(_:))
                btn.translatesAutoresizingMaskIntoConstraints = false
                btn.heightAnchor.constraint(equalToConstant: 28).isActive = true
                if !useTitle {
                    btn.widthAnchor.constraint(equalToConstant: 28).isActive = true
                }
                tabButtons[tab] = btn
                tabStack.addArrangedSubview(btn)
            }
        }
        refreshTabStyles()
    }

    private func refreshTabStyles() {
        for (tab, btn) in tabButtons {
            let isActive = tab == selectedTab
            btn.isActiveState = isActive
            btn.labelFont = .systemFont(ofSize: 12, weight: isActive ? .semibold : .medium)
            btn.updateAppearance()
        }
    }

    private func tooltip(for tab: RightInspectorTab) -> String {
        switch tab {
        case .answerSheet: "答题卡 (G)"
        case .filter: "筛选与排版 (⌘L)"
        case .note: "笔记与标签 (N)"
        case .feedback: "纠错讨论"
        case .tutor: "AI 助教 (I / ⌘J)"
        case .report: "成绩单"
        }
    }

    @objc private func tabClicked(_ sender: NSButton) {
        guard let raw = sender.identifier?.rawValue,
              let tab = RightInspectorTab(rawValue: raw) else { return }
        onSelectTab?(tab)
    }

    func show(_ content: RightInspectorContent) {
        _ = view
        applyChromeColors()

        switch content {
        case .quiz(_, let activeTab):
            titleLabel.isHidden = true
            tabStack.isHidden = false
            configureTabs([.answerSheet, .filter, .note, .feedback, .tutor], active: activeTab)
        case .exam(let vm, let activeTab):
            titleLabel.isHidden = true
            tabStack.isHidden = false
            configureTabs(vm.isSubmitted ? [.answerSheet, .report] : [.answerSheet], active: activeTab)
        default:
            tabStack.isHidden = true
            titleLabel.isHidden = false
            titleLabel.stringValue = content.title
        }

        if let old = currentHost {
            old.view.removeFromSuperview()
            old.removeFromParent()
            currentHost = nil
        }

        let viewBuilder: AnyView = switch content {
        case .quiz(let vm, let tab):
            AnyView(QuizInspectorBody(viewModel: vm, tab: tab))
        case .exam(let vm, let tab):
            AnyView(ExamInspectorBody(viewModel: vm, tab: tab))
        case .examReport(let course, let report, let scopeLabel, let onRetake):
            AnyView(
                ExamResultView(
                    course: course,
                    report: report,
                    scopeLabel: scopeLabel,
                    onReviewAll: nil,
                    onReviewMissed: nil,
                    onRetakeMissed: onRetake
                )
            )
        case .feedback(let course, let question, let onPractice):
            AnyView(QuestionFeedbackSheet(course: course, question: question, onPracticeQuestion: onPractice))
        case .vocab(let entry, let subjectName):
            AnyView(VocabDetailInspectorView(entry: entry, subjectName: subjectName))
        }

        let host = NSHostingController(rootView: ClinicalRootView(model: model, surfaceBackground: ClinicalTheme.railColor) { viewBuilder })
        host.sizingOptions = []
        addChild(host)
        contentArea.embed(host.view)
        currentHost = host
    }

    @objc private func closeClicked() {
        onClose?()
    }
}

final class ThemedSurfaceView: NSView {
    enum Surface {
        case rail
        case canvas
        case paper
        case chrome
    }

    private let surface: Surface

    init(surface: Surface) {
        self.surface = surface
        super.init(frame: .zero)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        applyColor()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyColor()
    }

    private func applyColor() {
        let color: NSColor = switch surface {
        case .rail: ClinicalTheme.railBg
        case .canvas: ClinicalTheme.canvasBg
        case .paper: ClinicalTheme.paperBg
        case .chrome: ClinicalTheme.chromeBg
        }
        layer?.backgroundColor = color.resolvedCGColor(for: effectiveAppearance)
    }
}

private struct QuizInspectorBody: View {
    @Environment(AppModel.self) private var appModel
    let viewModel: QuizSessionViewModel
    let tab: RightInspectorTab

    var body: some View {
        switch tab {
        case .answerSheet:
            MacAnswerSheetView(session: .quiz(viewModel))
        case .filter:
            QuizFilterSettingsSheet(viewModel: viewModel)
        case .note:
            if let q = viewModel.currentQuestion {
                NoteTagSheet(question: q, viewModel: viewModel)
                    .id(q.id)
            } else {
                emptyQuestionState
            }
        case .feedback:
            if let q = viewModel.currentQuestion {
                QuestionFeedbackSheet(course: viewModel.course, question: q)
                    .id(q.id)
            } else {
                emptyQuestionState
            }
        case .tutor:
            if let q = viewModel.currentQuestion {
                AITutorSheet(
                    course: viewModel.course,
                    question: q,
                    chapterTitle: appModel.chapterTitlesByCourse[viewModel.course.id]?[q.chapter],
                    record: viewModel.record(for: q.id),
                    isAnswerRevealed: viewModel.isRevealed(q)
                )
                .id(q.id)
            } else {
                emptyQuestionState
            }
        case .report:
            emptyQuestionState
        }
    }

    private var emptyQuestionState: some View {
        VStack(spacing: 8) {
            Image(systemName: "tray")
                .font(.title2)
                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            Text("当前列表暂无题目")
                .font(.system(size: 13))
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct ExamInspectorBody: View {
    let viewModel: ExamSessionViewModel
    let tab: RightInspectorTab

    var body: some View {
        switch tab {
        case .report:
            if let report = viewModel.report {
                ExamResultView(
                    course: viewModel.course,
                    report: report,
                    scopeLabel: viewModel.scopeLabel,
                    onReviewAll: {
                        viewModel.applyReviewFilter(.all)
                    },
                    onReviewMissed: report.missedIDs.isEmpty ? nil : {
                        viewModel.applyReviewFilter(.missed)
                    },
                    onRetakeMissed: nil
                )
            } else {
                MacAnswerSheetView(session: .exam(viewModel))
            }
        default:
            MacAnswerSheetView(session: .exam(viewModel))
        }
    }
}
