import AppKit
import MedQuizCore
import SwiftUI

@MainActor
final class StudyWindow: NSWindowController {
    let model: AppModel

    private let split = NSSplitViewController()
    private let source = SourceController()
    private let detailContainer = DetailContainerController()
    private let inspector: InspectorController

    private let leftItem: NSSplitViewItem
    private let detailItem: NSSplitViewItem
    private let inspectorItem: NSSplitViewItem

    private var destination: Destination = .home
    private var lastNonSearchDestination: Destination = .home
    private var activeOverlay: ActiveOverlay?
    private var backStack: [(viewController: NSViewController, breadcrumb: [BreadcrumbSegment], overlay: ActiveOverlay?)] = []
    private var catalogController: CatalogController?
    private var vocabController: VocabularyController?
    private var didAutoCollapseRail = false
    private var activeInspectorTab: RightInspectorTab?
    private var collapseObservation: NSKeyValueObservation?
    private var overlayObservationToken = UUID()
    nonisolated(unsafe) private var keyMonitor: Any?

    private enum ActiveOverlay {
        case quiz(QuizSessionViewModel)
        case examSetup(CourseIndexEntry)
        case exam(ExamSessionViewModel)
        case formulaLab
    }

    init(model: AppModel) {
        self.model = model
        self.inspector = InspectorController(model: model)
        self.leftItem = NSSplitViewItem(viewController: source)
        self.detailItem = NSSplitViewItem(viewController: detailContainer)
        self.inspectorItem = NSSplitViewItem(viewController: inspector)

        let frame = NSRect(x: 0, y: 0, width: 1260, height: 800)
        let window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        super.init(window: window)

        window.isReleasedWhenClosed = false
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        let emptyToolbar = NSToolbar(identifier: "MedQuizEmptyTitlebarSpacer")
        emptyToolbar.displayMode = .iconOnly
        emptyToolbar.allowsUserCustomization = false
        window.toolbar = emptyToolbar
        window.toolbarStyle = .unified
        window.isMovableByWindowBackground = false
        window.backgroundColor = ClinicalTheme.canvasBg
        window.contentMinSize = NSSize(width: 980, height: 620)
        window.setContentSize(frame.size)
        window.center()
        window.setFrameAutosaveName("MedQuizDesktopV2")

        leftItem.minimumThickness = 218
        leftItem.maximumThickness = 272
        leftItem.preferredThicknessFraction = 0.19
        leftItem.canCollapse = true
        leftItem.collapseBehavior = .useConstraints
        leftItem.holdingPriority = .defaultHigh

        detailItem.minimumThickness = 520
        detailItem.holdingPriority = .defaultLow

        inspectorItem.minimumThickness = 320
        inspectorItem.maximumThickness = 480
        inspectorItem.canCollapse = true
        inspectorItem.isCollapsed = true
        inspectorItem.collapseBehavior = .useConstraints
        inspectorItem.holdingPriority = .defaultHigh

        split.splitView.dividerStyle = .thin
        split.addSplitViewItem(leftItem)
        split.addSplitViewItem(detailItem)
        split.addSplitViewItem(inspectorItem)

        window.contentViewController = split
        window.initialFirstResponder = split.view

        collapseObservation = leftItem.observe(\.isCollapsed, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                self?.updateTrafficLightInset()
            }
        }

        // Wire sidebar callbacks
        source.selectPage = { [weak self] dest in self?.navigate(dest) }
        source.onToggleCollapse = { [weak self] in self?.toggleSource() }
        source.onSyncClicked = { [weak self] in self?.sync() }
        source.onSearchQueryChanged = { [weak self] _ in
            guard let self else { return }
            if self.destination != .search || self.activeOverlay != nil {
                if case .course(let c) = self.destination, self.activeOverlay == nil {
                    self.model.globalSearchScope = c.id
                } else if self.destination != .search {
                    self.model.globalSearchScope = nil
                }
                self.navigate(.search, keepSearchText: true)
            }
        }
        source.onSearchCleared = { [weak self] in
            guard let self else { return }
            if self.destination == .search && self.activeOverlay == nil {
                self.navigate(self.lastNonSearchDestination, keepSearchText: true)
            }
        }
        source.configure(model)

        detailContainer.onToggleSidebar = { [weak self] in self?.toggleSource() }
        detailContainer.onToggleTutor = { [weak self] in self?.toggleTutorInspector() }
        detailContainer.onToggleInspector = { [weak self] in self?.toggleInspector() }
        detailContainer.onOpenAnswerSheet = { [weak self] in self?.toggleStudyInspectorTab(.answerSheet) }
        detailContainer.onSelectLanguageMode = { [weak self] mode in
            guard let self else { return }
            switch self.activeOverlay {
            case .quiz(let vm): vm.languageMode = mode
            case .exam(let vm): vm.languageMode = mode
            default: break
            }
            self.refreshHeader()
        }
        detailContainer.onRequestSubmitExam = { [weak self] in
            guard let self, case .exam(let vm) = self.activeOverlay else { return }
            self.confirmSubmitExam(vm)
        }
        detailContainer.onBack = { [weak self] in self?.back() }
        detailContainer.onDoubleClickHeader = { [weak self] in self?.window?.performZoom(nil) }

        inspector.onClose = { [weak self] in self?.closeInspector() }
        inspector.onSelectTab = { [weak self] tab in self?.switchInspectorTab(tab) }

        model.onRequestSettings = { [weak self] in self?.navigate(.settings) }
        model.onNavigate = { [weak self] dest in self?.navigate(dest) }
        model.onOpenQuiz = { [weak self] payload, applyFilter in self?.openQuiz(payload, applyFilter: applyFilter) }
        model.onOpenExamSetup = { [weak self] course, manifest, qs, recs, hist in
            self?.openExamSetup(course: course, manifest: manifest, questions: qs, records: recs, history: hist)
        }
        model.onOpenExam = { [weak self] config in self?.openExam(config) }
        model.onOpenInspector = { [weak self] content in self?.openInspector(content) }
        model.onCloseInspector = { [weak self] in self?.closeInspector() }
        model.onOpenFormulaLab = { [weak self] in self?.openFormulaLab() }

        updateTrafficLightInset()
        installKeyboardMonitor()
        navigate(.home)
        DispatchQueue.main.async { [weak self] in
            self?.window?.makeFirstResponder(nil)
        }
        observeModel()
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
        }
    }

    // MARK: - Split View & Chrome Sync

    private func updateTrafficLightInset() {
        detailContainer.setSidebarCollapsed(leftItem.isCollapsed)
    }

    private func observeModel() {
        withObservationTracking {
            source.update(model, selection: destination)
            _ = model.courseSummaries
            _ = model.contentIndex
            _ = model.isUsingOverlay
            _ = model.cloudSyncState
            _ = model.homeSyncBanner
            _ = model.preferences.englishFont
            _ = model.preferences.chineseFont
            _ = model.fontDownloader.catalogVersion
        } onChange: { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.catalogController?.refreshIfNeeded()
                self.refreshHeader()
                self.observeModel()
            }
        }
    }

    // MARK: - Navigation & Focus Mode

    func navigate(_ page: Destination, keepSearchText: Bool = false) {
        guardConfirmExitExamIfNeeded { [weak self] in
            guard let self else { return }
            self.cleanupActiveSessionIfNeeded()
            if page != .search {
                self.lastNonSearchDestination = page
                if !keepSearchText && !self.model.globalSearchQuery.isEmpty {
                    self.model.globalSearchQuery = ""
                    self.source.setSearchText("", notify: false)
                }
            }
            self.destination = page
            self.activeOverlay = nil
            self.backStack.removeAll()
            self.catalogController = nil
            self.vocabController = nil
            self.model.focusedCourseStack = []
            self.exitFocusModeAndCloseInspector()

            switch page {
            case .home:
                let vc = CatalogController(model: model, course: nil)
                vc.owner = self
                catalogController = vc
                detailContainer.show(vc, animated: false)
            case .course(let c):
                model.pushFocusedCourse(c.id)
                let vc = CatalogController(model: model, course: c)
                vc.owner = self
                catalogController = vc
                detailContainer.show(vc, animated: false)
            case .review:
                detailContainer.show(host(ReviewHubView()), animated: false)
            case .analytics:
                detailContainer.show(host(AnalyticsView()), animated: false)
            case .forum:
                detailContainer.show(host(CorrectionForumView()), animated: false)
            case .vocab:
                let vc = VocabularyController(model: model)
                vocabController = vc
                detailContainer.show(vc, animated: false)
            case .search:
                detailContainer.show(host(GlobalSearchView()), animated: false)
            case .settings:
                detailContainer.show(host(SettingsTabView()), animated: false)
            }

            self.refreshHeader()
            self.source.update(self.model, selection: page)
        }
    }

    func performSidebarSearch(_ query: String) {
        source.setSearchText(query, notify: true)
    }

    private func openQuiz(_ payload: GlobalResumeLaunchPayload, applyFilter: Bool) {
        guardConfirmExitExamIfNeeded { [weak self] in
            guard let self else { return }
            if let old = self.detailContainer.currentChild {
                self.backStack.append((old, self.currentBreadcrumbs(), self.activeOverlay))
            }
            let vm = QuizSessionViewModel(
                course: payload.course,
                title: payload.title,
                questions: payload.questions,
                initialQuestionID: payload.initialQuestionID,
                initialRecords: payload.records,
                repository: self.model.repository,
                database: self.model.database,
                preferences: self.model.preferences,
                initialFilterMemory: applyFilter ? self.model.filterMemory(for: payload.course.id) : nil,
                onRecordsChanged: { [weak self] in
                    guard let self else { return }
                    Task { await self.model.refreshSummaries() }
                    self.model.scheduleDebouncedSync(for: payload.course.id)
                },
                onPreferencesChanged: { [weak self] next in
                    self?.model.updatePreferences { $0 = next }
                },
                onSessionUpdated: { [weak self] session in
                    self?.model.updateLastSessionCache(course: payload.course.id, session: session)
                },
                onFilterMemoryChanged: { [weak self] mem in
                    if applyFilter {
                        self?.model.saveFilterMemory(mem, for: payload.course.id)
                    }
                }
            )
            self.activeOverlay = .quiz(vm)
            self.enterFocusMode()
            let vc = self.host(QuizSessionView(viewModel: vm) { [weak self] tab in
                self?.toggleStudyInspectorTab(tab)
            })
            self.detailContainer.show(vc, animated: false)
            self.refreshHeader()
            self.observeActiveOverlay()
        }
    }

    private func openExamSetup(
        course: CourseIndexEntry,
        manifest: CourseManifest,
        questions: [Question],
        records: [String: StudyRecord],
        history: [ExamHistoryEntry]
    ) {
        guardConfirmExitExamIfNeeded { [weak self] in
            guard let self else { return }
            if let old = self.detailContainer.currentChild {
                self.backStack.append((old, self.currentBreadcrumbs(), self.activeOverlay))
            }
            self.activeOverlay = .examSetup(course)
            self.exitFocusModeAndCloseInspector()
            let setup = ExamSetupView(
                course: course,
                manifest: manifest,
                allQuestions: questions,
                records: records,
                examHistory: history,
                onStateChanged: { [weak self] in
                    guard let self else { return }
                    Task { await self.model.refreshSummaries() }
                }
            )
            self.detailContainer.show(self.host(setup), animated: false)
            self.refreshHeader()
        }
    }

    private func openExam(_ config: ExamLaunchConfig) {
        if let old = detailContainer.currentChild {
            backStack.append((old, currentBreadcrumbs(), activeOverlay))
        }
        let vm = ExamSessionViewModel(
            course: config.course,
            chapters: config.chapters,
            questions: config.questions,
            scopeLabel: config.scopeLabel,
            selectedTypes: config.selectedTypes,
            blueprint: config.blueprint,
            existingRecords: config.initialRecords,
            preferences: model.preferences,
            repository: model.repository,
            database: model.database,
            onPersisted: { [weak self] in
                config.onFinished()
                self?.model.scheduleDebouncedSync(for: config.course.id)
            }
        )
        vm.startTimer()
        activeOverlay = .exam(vm)
        enterFocusMode()
        let vc = host(ExamSessionView(viewModel: vm) { [weak self] in
            guard let self else { return }
            self.openInspector(.exam(vm, .report))
        })
        detailContainer.show(vc, animated: false)
        refreshHeader()
        observeActiveOverlay()
    }

    private func openFormulaLab() {
        if let old = detailContainer.currentChild {
            backStack.append((old, currentBreadcrumbs(), activeOverlay))
        }
        activeOverlay = .formulaLab
        detailContainer.show(host(FormulaLabView()), animated: false)
        refreshHeader()
    }

    private func cleanupActiveSessionIfNeeded() {
        if case .quiz(let vm) = activeOverlay {
            vm.cancelAutoNext()
            vm.persistLastSession()
            if model.isSignedIn {
                let cid = vm.course.id
                Task { await model.syncCourseIfSignedIn(cid) }
            }
        } else if case .exam(let vm) = activeOverlay {
            vm.stopTimers()
        }
    }

    private func enterFocusMode() {
        if !leftItem.isCollapsed {
            didAutoCollapseRail = true
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.22
                leftItem.animator().isCollapsed = true
            } completionHandler: { [weak self] in
                Task { @MainActor in self?.updateTrafficLightInset() }
            }
        }
        updateTrafficLightInset()
        closeInspector()
    }

    private func exitFocusModeAndCloseInspector() {
        closeInspector()
        if didAutoCollapseRail {
            didAutoCollapseRail = false
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.22
                leftItem.animator().isCollapsed = false
            } completionHandler: { [weak self] in
                Task { @MainActor in self?.updateTrafficLightInset() }
            }
        }
        updateTrafficLightInset()
    }

    // MARK: - Right Inspector

    func openInspector(_ content: RightInspectorContent) {
        switch content {
        case .quiz(_, let tab), .exam(_, let tab):
            activeInspectorTab = tab
        default:
            activeInspectorTab = nil
        }
        inspector.show(content)
        if inspectorItem.isCollapsed {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.20
                inspectorItem.animator().isCollapsed = false
            }
        }
        refreshHeader()
    }

    func closeInspector() {
        activeInspectorTab = nil
        if !inspectorItem.isCollapsed {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.18
                inspectorItem.animator().isCollapsed = true
            }
        }
        refreshHeader()
    }

    private func switchInspectorTab(_ tab: RightInspectorTab) {
        switch activeOverlay {
        case .quiz(let vm):
            openInspector(.quiz(vm, tab))
        case .exam(let vm):
            openInspector(.exam(vm, tab))
        default:
            break
        }
    }

    private func toggleStudyInspectorTab(_ tab: RightInspectorTab) {
        if !inspectorItem.isCollapsed && activeInspectorTab == tab {
            closeInspector()
        } else {
            switchInspectorTab(tab)
        }
    }

    // MARK: - Back & Exam Guard

    private func guardConfirmExitExamIfNeeded(_ proceed: @escaping () -> Void) {
        guard case .exam(let vm) = activeOverlay, !vm.isSubmitted, let window else {
            proceed()
            return
        }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "放弃本次模拟？"
        alert.informativeText = "当前已作答 \(vm.answeredCount) / \(vm.allExamQuestions.count) 题，放弃后本次答卷不会计入记录。"
        alert.addButton(withTitle: "继续作答")
        alert.addButton(withTitle: "直接交卷")
        alert.addButton(withTitle: "放弃并退出")
        alert.beginSheetModal(for: window) { [weak self] response in
            Task { @MainActor in
                guard let self else { return }
                switch response {
                case .alertSecondButtonReturn:
                    await vm.submitExam()
                    self.openInspector(.exam(vm, .report))
                case .alertThirdButtonReturn:
                    vm.stopTimers()
                    proceed()
                default:
                    break
                }
            }
        }
    }

    private func popBack() {
        cleanupActiveSessionIfNeeded()
        if let entry = backStack.popLast() {
            activeOverlay = entry.overlay
            detailContainer.show(entry.viewController, animated: false)
            if activeOverlay == nil {
                exitFocusModeAndCloseInspector()
                catalogController?.reload()
            } else if case .examSetup = activeOverlay {
                exitFocusModeAndCloseInspector()
            } else {
                closeInspector()
            }
            refreshHeader()
        } else {
            navigate(.home)
        }
    }

    // MARK: - Header Rendering

    private func currentBreadcrumbs() -> [BreadcrumbSegment] {
        switch activeOverlay {
        case .quiz(let vm):
            return [
                BreadcrumbSegment(label: vm.course.shortName) { [weak self] in self?.back() },
                BreadcrumbSegment(label: vm.title, action: nil)
            ]
        case .examSetup(let course):
            return [
                BreadcrumbSegment(label: course.shortName) { [weak self] in self?.back() },
                BreadcrumbSegment(label: "模拟自测", action: nil)
            ]
        case .exam(let vm):
            return [
                BreadcrumbSegment(label: vm.course.shortName) { [weak self] in self?.back() },
                BreadcrumbSegment(label: vm.isSubmitted ? "试卷复盘 · \(vm.scopeLabel)" : "模拟自测 · \(vm.scopeLabel)", action: nil)
            ]
        case .formulaLab:
            return [
                BreadcrumbSegment(label: "设置") { [weak self] in self?.back() },
                BreadcrumbSegment(label: "公式与排版自检", action: nil)
            ]
        case nil:
            // Keep root browsing headers ultra-minimal: page body already shows the title.
            return []
        }
    }

    private func observeActiveOverlay() {
        let token = UUID()
        overlayObservationToken = token
        trackOverlayState(token: token)
    }

    private func trackOverlayState(token: UUID) {
        guard overlayObservationToken == token else { return }
        switch activeOverlay {
        case .quiz(let vm):
            withObservationTracking {
                _ = vm.currentIndex
                _ = vm.questions.count
                _ = vm.languageMode
                _ = vm.hasActiveFilter
            } onChange: { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self, self.overlayObservationToken == token else { return }
                    self.refreshHeader()
                    self.trackOverlayState(token: token)
                }
            }
        case .exam(let vm):
            withObservationTracking {
                _ = vm.timerText
                _ = vm.isTimerLow
                _ = vm.isSubmitted
                _ = vm.languageMode
            } onChange: { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self, self.overlayObservationToken == token else { return }
                    self.refreshHeader()
                    self.trackOverlayState(token: token)
                }
            }
        default:
            break
        }
    }

    private func refreshHeader() {
        let canGoBack = !backStack.isEmpty || activeOverlay != nil
        let backLabel: String? = switch activeOverlay {
        case .exam(let vm): vm.isSubmitted ? "退出复盘" : "退出考试"
        default: nil
        }

        let showTutorBtn: Bool = {
            if case .quiz = activeOverlay { return inspectorItem.isCollapsed }
            return false
        }()
        let tutorOpen = false

        let showInspectorBtn: Bool = switch activeOverlay {
        case .quiz, .exam: true
        default: false
        }
        let inspectorBadge: Bool = {
            if case .quiz(let vm) = activeOverlay { return vm.hasActiveFilter && inspectorItem.isCollapsed }
            return false
        }()

        var counterText: String? = nil
        var timerText: String? = nil
        var timerIsLow = false
        var showSubmitBtn = false
        var languageMode: QuestionLanguageMode? = nil
        var syncBanner: (text: String, isError: Bool)? = nil

        switch activeOverlay {
        case .quiz(let vm):
            counterText = "\(vm.questions.isEmpty ? 0 : vm.currentIndex + 1) / \(vm.questions.count)"
            if vm.course.bilingual { languageMode = vm.languageMode }
        case .exam(let vm):
            timerText = vm.isSubmitted ? "已交卷复盘" : vm.timerText
            timerIsLow = vm.isTimerLow && !vm.isSubmitted
            showSubmitBtn = !vm.isSubmitted
            if vm.course.bilingual { languageMode = vm.languageMode }
        default:
            syncBanner = model.homeSyncBanner
        }

        detailContainer.updateHeader(
            canGoBack: canGoBack,
            backLabel: backLabel,
            breadcrumbs: currentBreadcrumbs(),
            syncBanner: syncBanner,
            counterText: counterText,
            timerText: timerText,
            timerIsLow: timerIsLow,
            languageMode: languageMode,
            showSubmitButton: showSubmitBtn,
            showsTutorButton: showTutorBtn,
            tutorOpen: tutorOpen,
            showsInspectorButton: showInspectorBtn,
            inspectorOpen: !inspectorItem.isCollapsed,
            inspectorBadge: inspectorBadge
        )
    }

    private func confirmSubmitExam(_ vm: ExamSessionViewModel) {
        guard let window else { return }
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = "确认交卷？"
        alert.informativeText = vm.unansweredCount > 0
            ? "还有 \(vm.unansweredCount) 题未作答，确认现在交卷并评分吗？"
            : "全部 \(vm.allExamQuestions.count) 题已作答，交卷后立即生成成绩单。"
        alert.addButton(withTitle: "确认交卷")
        alert.addButton(withTitle: "继续检查")
        alert.beginSheetModal(for: window) { [weak self] response in
            Task { @MainActor in
                guard response == .alertFirstButtonReturn else { return }
                await vm.submitExam()
                self?.openInspector(.exam(vm, .report))
                self?.refreshHeader()
            }
        }
    }

    // MARK: - Hosting Helper

    private func host<V: View>(_ content: V) -> NSViewController {
        let vc = NSHostingController(rootView: ClinicalRootView(model: model) { content })
        vc.sizingOptions = []
        return vc
    }

    // MARK: - Focus-Safe Keyboard Monitor

    private func installKeyboardMonitor() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            return self.handleKeyDown(event)
        }
    }

    private func isEditingText() -> Bool {
        guard let responder = window?.firstResponder else { return false }
        return responder is NSTextView || responder is NSTextField
    }

    private func handleKeyDown(_ event: NSEvent) -> NSEvent? {
        guard event.window === window, window?.attachedSheet == nil else { return event }
        let mods = event.modifierFlags.intersection([.command, .control, .option])
        guard mods.isEmpty else { return event }

        if event.keyCode == 53 {
            if let textView = window?.firstResponder as? NSTextView, textView.hasMarkedText() {
                return event
            }
            if !inspectorItem.isCollapsed {
                closeInspector()
                return nil
            }
            if activeOverlay != nil && !isEditingText() {
                back()
                return nil
            }
            return event
        }

        guard !isEditingText() else { return event }

        switch activeOverlay {
        case .quiz(let vm):
            return handleQuizKey(event, vm: vm)
        case .exam(let vm):
            return handleExamKey(event, vm: vm)
        default:
            return event
        }
    }

    private func handleQuizKey(_ event: NSEvent, vm: QuizSessionViewModel) -> NSEvent? {
        switch event.keyCode {
        case 123: vm.goPrevious(); return nil
        case 124: vm.goNext(); return nil
        case 36:
            if let q = vm.currentQuestion {
                let kind = QuizEngine.kind(for: q)
                if kind == .multiChoice && !vm.isAnswered(q) {
                    vm.submitMultiChoice(for: q)
                    return nil
                } else if kind == .subjective && !vm.isRevealed(q) {
                    vm.revealSubjective(for: q)
                    return nil
                }
            }
            return event
        default: break
        }

        guard let chars = event.charactersIgnoringModifiers?.lowercased(), chars.count == 1,
              let q = vm.currentQuestion else { return event }
        let kind = QuizEngine.kind(for: q)

        switch chars {
        case "a", "b", "c", "d", "e":
            if chars == "b" && !q.sortedOptionKeys.contains("B") {
                vm.toggleBookmark(for: q)
                return nil
            }
            let key = chars.uppercased()
            if kind == .singleChoice && !vm.isAnswered(q) && q.sortedOptionKeys.contains(key) {
                vm.selectSingleChoice(key, for: q)
                return nil
            }
            if kind == .multiChoice && !vm.isAnswered(q) && q.sortedOptionKeys.contains(key) {
                vm.toggleMultiChoice(key, for: q)
                return nil
            }
            if chars == "b" {
                vm.toggleBookmark(for: q)
                return nil
            }
        case "1", "2", "3", "4", "5":
            let idx = Int(chars)! - 1
            if kind == .subjective && vm.isRevealed(q) {
                let outcomes: [SRSOutcome] = [.unmastered, .fuzzy, .mastered]
                if outcomes.indices.contains(idx) {
                    vm.gradeSubjective(outcomes[idx], for: q)
                    return nil
                }
            } else {
                let keys = q.sortedOptionKeys
                if keys.indices.contains(idx) {
                    if kind == .singleChoice && !vm.isAnswered(q) {
                        vm.selectSingleChoice(keys[idx], for: q)
                        return nil
                    } else if kind == .multiChoice && !vm.isAnswered(q) {
                        vm.toggleMultiChoice(keys[idx], for: q)
                        return nil
                    }
                }
            }
        case "f": vm.toggleBookmark(for: q); return nil
        case "m": vm.markFuzzy(for: q); return nil
        case "g": toggleStudyInspectorTab(.answerSheet); return nil
        case "n": toggleStudyInspectorTab(.note); return nil
        case "i": toggleStudyInspectorTab(.tutor); return nil
        default: break
        }
        return event
    }

    private func handleExamKey(_ event: NSEvent, vm: ExamSessionViewModel) -> NSEvent? {
        switch event.keyCode {
        case 123: vm.goPrevious(); return nil
        case 124: vm.goNext(); return nil
        case 36:
            if let q = vm.currentQuestion, vm.isInstantCheck && !vm.isRevealed(q) {
                let kind = QuizEngine.kind(for: q)
                if kind == .multiChoice { vm.checkMultiChoiceInstant(for: q); return nil }
                if kind == .subjective { vm.revealSubjectiveInstant(for: q); return nil }
            }
            return event
        default: break
        }

        guard let chars = event.charactersIgnoringModifiers?.lowercased(), chars.count == 1,
              let q = vm.currentQuestion else { return event }
        let kind = QuizEngine.kind(for: q)

        switch chars {
        case "a", "b", "c", "d", "e":
            let key = chars.uppercased()
            if q.sortedOptionKeys.contains(key) {
                if kind == .singleChoice { vm.selectSingleChoice(key, for: q); return nil }
                if kind == .multiChoice { vm.toggleMultiChoice(key, for: q); return nil }
            }
        case "1", "2", "3", "4", "5":
            let idx = Int(chars)! - 1
            if kind == .subjective && vm.isRevealed(q) {
                let outcomes: [SRSOutcome] = [.unmastered, .fuzzy, .mastered]
                if outcomes.indices.contains(idx) { vm.setSelfGrade(outcomes[idx], for: q); return nil }
            } else {
                let keys = q.sortedOptionKeys
                if keys.indices.contains(idx) {
                    if kind == .singleChoice { vm.selectSingleChoice(keys[idx], for: q); return nil }
                    if kind == .multiChoice { vm.toggleMultiChoice(keys[idx], for: q); return nil }
                }
            }
        case "f": vm.toggleFlag(for: q); return nil
        case "g": toggleStudyInspectorTab(.answerSheet); return nil
        default: break
        }
        return event
    }

    // MARK: - Menu Actions

    @objc func home() { navigate(.home) }
    @objc func review() { navigate(.review) }
    @objc func analytics() { navigate(.analytics) }
    @objc func forum() { navigate(.forum) }
    @objc func vocabulary() { navigate(.vocab) }
    @objc func settings() { navigate(.settings) }
    @objc func resume() { model.openActiveResumeSession() }

    @objc func search() {
        if leftItem.isCollapsed {
            didAutoCollapseRail = false
            leftItem.isCollapsed = false
            updateTrafficLightInset()
        }
        source.focusSearchField()
    }

    @objc func sync() {
        if !model.isSignedIn { navigate(.settings); return }
        Task {
            _ = await model.syncProgressFromHome()
            catalogController?.reload()
        }
    }

    @objc func toggleSource() {
        if leftItem.isCollapsed {
            didAutoCollapseRail = false
        }
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.20
            leftItem.animator().isCollapsed.toggle()
        } completionHandler: { [weak self] in
            Task { @MainActor in self?.updateTrafficLightInset() }
        }
        updateTrafficLightInset()
    }

    @objc func toggleInspector() {
        if inspectorItem.isCollapsed {
            if case .quiz(let vm) = activeOverlay {
                openInspector(.quiz(vm, .answerSheet))
            } else if case .exam(let vm) = activeOverlay {
                openInspector(.exam(vm, vm.isSubmitted ? .report : .answerSheet))
            }
        } else {
            closeInspector()
        }
    }

    @objc func toggleFilterInspector() {
        if case .quiz = activeOverlay {
            toggleStudyInspectorTab(.filter)
        }
    }

    @objc func toggleTutorInspector() {
        if case .quiz = activeOverlay {
            toggleStudyInspectorTab(.tutor)
        }
    }

    @objc func back() {
        guardConfirmExitExamIfNeeded { [weak self] in
            self?.popBack()
        }
    }
}

// MARK: - Detail Container & Seamless 44pt Header Bar

struct BreadcrumbSegment {
    let label: String
    let action: (() -> Void)?
}

@MainActor
private final class DetailContainerController: NSViewController {
    var onToggleSidebar: (() -> Void)?
    var onToggleTutor: (() -> Void)?
    var onToggleInspector: (() -> Void)?
    var onOpenAnswerSheet: (() -> Void)?
    var onSelectLanguageMode: ((QuestionLanguageMode) -> Void)?
    var onRequestSubmitExam: (() -> Void)?
    var onBack: (() -> Void)?
    var onDoubleClickHeader: (() -> Void)?

    private let headerBar = DraggableChromeView()
    private let headerLine = NSView()
    private let sidebarButton = FlatHoverButton(
        style: .ghost,
        symbol: "sidebar.leading",
        pointSize: 13,
        weight: .medium,
        accessibilityDescription: "展开导航栏"
    )
    private let backButton = FlatHoverButton(
        style: .ghost,
        symbol: "chevron.left",
        pointSize: 12.5,
        weight: .medium,
        accessibilityDescription: "返回"
    )
    private let breadcrumbStack = NSStackView()

    // Pure AppKit trailing controls — guarantees exact vertical centering on macOS 27
    private let trailingStack = NSStackView()
    private let syncBannerLabel = NSTextField.desktop("", size: 11.5, weight: .medium, digits: true)
    private let counterButton = FlatHoverButton(style: .ghost, title: "")
    private let timerPill = NSView()
    private let timerLabel = NSTextField.desktop("", size: 12.5, weight: .medium, digits: true)
    private let languageButton = FlatHoverButton(
        style: .ghost,
        title: "中",
        symbol: "chevron.down",
        pointSize: 8.5,
        weight: .semibold,
        imagePosition: .imageTrailing
    )
    private let submitButton = FlatHoverButton(style: .primary, title: "交卷")

    private let aiTutorButton = FlatHoverButton(
        style: .ghost,
        symbol: "sparkles",
        pointSize: 12.5,
        weight: .medium,
        accessibilityDescription: "AI 助教"
    )
    private let inspectorButton = FlatHoverButton(
        style: .ghost,
        symbol: "sidebar.trailing",
        pointSize: 12.5,
        weight: .medium,
        accessibilityDescription: "切换右侧检查器"
    )
    private let inspectorDot = NSView()
    private let contentArea = NSView()

    private var leadingConstraint: NSLayoutConstraint!
    private var showHeaderLine = false
    private var currentLanguageMode: QuestionLanguageMode = .zh
    private var currentTimerIsLow = false
    private var currentSyncIsError = false
    private(set) var currentChild: NSViewController?

    override func loadView() {
        view = ThemedSurfaceView(surface: .canvas)

        headerBar.wantsLayer = true
        headerBar.onDoubleClick = { [weak self] in self?.onDoubleClickHeader?() }
        headerBar.onAppearanceChanged = { [weak self] in self?.applyChromeColors() }
        headerLine.wantsLayer = true
        headerLine.isHidden = true

        sidebarButton.target = self
        sidebarButton.action = #selector(sidebarClicked)
        sidebarButton.toolTip = "展开导航栏 (⌃⌘S)"

        aiTutorButton.target = self
        aiTutorButton.action = #selector(tutorClicked)
        aiTutorButton.toolTip = "AI 助教 (I / ⌘J)"
        aiTutorButton.isHidden = true

        inspectorButton.target = self
        inspectorButton.action = #selector(inspectorClicked)
        inspectorButton.toolTip = "右侧工具栏：答题卡 / 筛选 / 笔记 / 纠错 / AI (⌥⌘I)"
        inspectorButton.isHidden = true

        inspectorDot.wantsLayer = true
        inspectorDot.layer?.cornerRadius = 3
        inspectorDot.isHidden = true

        backButton.labelFont = .systemFont(ofSize: 12.5, weight: .medium)
        backButton.horizontalPadding = 8
        backButton.target = self
        backButton.action = #selector(backClicked)
        backButton.toolTip = "返回上一页 (⌘[)"

        counterButton.labelFont = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        counterButton.horizontalPadding = 8
        counterButton.target = self
        counterButton.action = #selector(counterClicked)
        counterButton.toolTip = "打开答题卡 (G)"
        counterButton.isHidden = true

        timerPill.wantsLayer = true
        timerPill.layer?.cornerRadius = 6
        timerPill.addSubview(timerLabel)
        timerLabel.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            timerLabel.leadingAnchor.constraint(equalTo: timerPill.leadingAnchor, constant: 8),
            timerLabel.trailingAnchor.constraint(equalTo: timerPill.trailingAnchor, constant: -8),
            timerLabel.centerYAnchor.constraint(equalTo: timerPill.centerYAnchor),
            timerPill.heightAnchor.constraint(equalToConstant: 26)
        ])
        timerPill.isHidden = true

        languageButton.labelFont = .systemFont(ofSize: 12, weight: .medium)
        languageButton.horizontalPadding = 8
        languageButton.target = self
        languageButton.action = #selector(languageClicked)
        languageButton.toolTip = "切换题干语言"
        languageButton.isHidden = true

        submitButton.labelFont = .systemFont(ofSize: 12, weight: .semibold)
        submitButton.horizontalPadding = 12
        submitButton.target = self
        submitButton.action = #selector(submitClicked)
        submitButton.isHidden = true

        syncBannerLabel.isHidden = true

        breadcrumbStack.orientation = .horizontal
        breadcrumbStack.alignment = .centerY
        breadcrumbStack.spacing = 6
        breadcrumbStack.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        trailingStack.orientation = .horizontal
        trailingStack.alignment = .centerY
        trailingStack.spacing = 4
        trailingStack.setContentHuggingPriority(.required, for: .horizontal)
        trailingStack.setContentCompressionResistancePriority(.required, for: .horizontal)
        for v in [syncBannerLabel, counterButton, timerPill, languageButton, submitButton, aiTutorButton, inspectorButton] {
            trailingStack.addArrangedSubview(v)
        }

        let leftGroup = NSStackView(views: [sidebarButton, backButton, breadcrumbStack])
        leftGroup.orientation = .horizontal
        leftGroup.alignment = .centerY
        leftGroup.spacing = 6

        for sub in [leftGroup, trailingStack, inspectorDot, headerLine] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            headerBar.addSubview(sub)
        }
        for sub in [headerBar, contentArea] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(sub)
        }

        leadingConstraint = leftGroup.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor, constant: 18)

        NSLayoutConstraint.activate([
            headerBar.topAnchor.constraint(equalTo: view.topAnchor),
            headerBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerBar.heightAnchor.constraint(equalToConstant: ClinicalTheme.headerHeight),

            leadingConstraint,
            leftGroup.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),
            leftGroup.trailingAnchor.constraint(lessThanOrEqualTo: trailingStack.leadingAnchor, constant: -12),

            sidebarButton.widthAnchor.constraint(equalToConstant: 28),
            sidebarButton.heightAnchor.constraint(equalToConstant: 28),
            backButton.heightAnchor.constraint(equalToConstant: 28),

            counterButton.heightAnchor.constraint(equalToConstant: 28),
            languageButton.heightAnchor.constraint(equalToConstant: 28),
            submitButton.heightAnchor.constraint(equalToConstant: 28),
            aiTutorButton.widthAnchor.constraint(equalToConstant: 28),
            aiTutorButton.heightAnchor.constraint(equalToConstant: 28),
            inspectorButton.widthAnchor.constraint(equalToConstant: 28),
            inspectorButton.heightAnchor.constraint(equalToConstant: 28),

            trailingStack.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor, constant: -12),
            trailingStack.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),
            trailingStack.heightAnchor.constraint(equalToConstant: 28),

            inspectorDot.topAnchor.constraint(equalTo: inspectorButton.topAnchor, constant: 4),
            inspectorDot.trailingAnchor.constraint(equalTo: inspectorButton.trailingAnchor, constant: -4),
            inspectorDot.widthAnchor.constraint(equalToConstant: 6),
            inspectorDot.heightAnchor.constraint(equalToConstant: 6),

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
        headerBar.layer?.backgroundColor = ClinicalTheme.canvasBg.resolvedCGColor(for: app)
        headerLine.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
        headerLine.isHidden = !showHeaderLine
        inspectorDot.layer?.backgroundColor = ClinicalTheme.accent.resolvedCGColor(for: app)

        timerLabel.textColor = (currentTimerIsLow ? ClinicalTheme.wrong : ClinicalTheme.inkSecondary).resolvedNSColor(for: app)
        timerPill.layer?.backgroundColor = (currentTimerIsLow ? ClinicalTheme.wrong.withAlphaComponent(0.10) : NSColor.clear).resolvedCGColor(for: app)
        syncBannerLabel.textColor = (currentSyncIsError ? ClinicalTheme.wrong : ClinicalTheme.correct).resolvedNSColor(for: app)

        for btn in [sidebarButton, backButton, counterButton, languageButton, submitButton, aiTutorButton, inspectorButton] {
            btn.updateAppearance()
        }
    }

    func setSidebarCollapsed(_ collapsed: Bool) {
        _ = view
        leadingConstraint.constant = collapsed ? 92 : 18
        sidebarButton.isHidden = !collapsed
    }

    func updateHeader(
        canGoBack: Bool,
        backLabel: String?,
        breadcrumbs: [BreadcrumbSegment],
        syncBanner: (text: String, isError: Bool)?,
        counterText: String?,
        timerText: String?,
        timerIsLow: Bool,
        languageMode: QuestionLanguageMode?,
        showSubmitButton: Bool,
        showsTutorButton: Bool,
        tutorOpen: Bool,
        showsInspectorButton: Bool,
        inspectorOpen: Bool,
        inspectorBadge: Bool
    ) {
        _ = view
        showHeaderLine = canGoBack
        backButton.isHidden = !canGoBack
        if let backLabel, !backLabel.isEmpty {
            backButton.imagePosition = .imageLeading
            backButton.buttonTitle = backLabel
            backButton.horizontalPadding = 8
            backButton.setAccessibilityLabel(backLabel)
            backButton.toolTip = backLabel
        } else {
            backButton.imagePosition = .imageOnly
            backButton.buttonTitle = ""
            backButton.horizontalPadding = 6
            backButton.setAccessibilityLabel("返回")
            backButton.toolTip = "返回上一页 (⌘[)"
        }
        backButton.invalidateIntrinsicContentSize()

        if let syncBanner {
            syncBannerLabel.stringValue = syncBanner.text
            currentSyncIsError = syncBanner.isError
            syncBannerLabel.isHidden = false
        } else {
            syncBannerLabel.isHidden = true
        }

        if let counterText {
            counterButton.buttonTitle = counterText
            counterButton.invalidateIntrinsicContentSize()
            counterButton.isHidden = false
        } else {
            counterButton.isHidden = true
        }

        if let timerText {
            timerLabel.stringValue = timerText
            currentTimerIsLow = timerIsLow
            timerPill.isHidden = false
        } else {
            timerPill.isHidden = true
        }

        if let languageMode {
            currentLanguageMode = languageMode
            languageButton.buttonTitle = languageMode.shortLabel
            languageButton.invalidateIntrinsicContentSize()
            languageButton.isHidden = false
        } else {
            languageButton.isHidden = true
        }

        submitButton.isHidden = !showSubmitButton

        aiTutorButton.isHidden = !showsTutorButton
        aiTutorButton.isActiveState = tutorOpen

        inspectorButton.isHidden = !showsInspectorButton
        inspectorDot.isHidden = !inspectorBadge
        inspectorButton.isActiveState = inspectorOpen && !tutorOpen

        for v in breadcrumbStack.arrangedSubviews {
            breadcrumbStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        for (idx, seg) in breadcrumbs.enumerated() {
            if idx > 0 {
                let sep = NSTextField(labelWithString: "/")
                sep.font = .systemFont(ofSize: 12, weight: .regular)
                sep.textColor = ClinicalTheme.inkTertiary
                breadcrumbStack.addArrangedSubview(sep)
            }
            if let action = seg.action {
                let btn = ActionLinkButton(title: seg.label, handler: action)
                btn.attributedTitle = NSAttributedString(
                    string: seg.label,
                    attributes: [
                        .font: NSFont.systemFont(ofSize: 13, weight: .regular),
                        .foregroundColor: ClinicalTheme.inkSecondary.resolvedNSColor(for: view.effectiveAppearance)
                    ]
                )
                btn.isBordered = false
                btn.lineBreakMode = .byTruncatingTail
                breadcrumbStack.addArrangedSubview(btn)
            } else {
                let lbl = NSTextField.desktop(seg.label, size: 13, weight: .medium, color: ClinicalTheme.inkPrimary)
                breadcrumbStack.addArrangedSubview(lbl)
            }
        }

        applyChromeColors()
        headerBar.needsLayout = true
        headerBar.layoutSubtreeIfNeeded()
    }

    func show(_ vc: NSViewController, animated: Bool) {
        _ = view
        if let old = currentChild {
            old.view.removeFromSuperview()
            old.removeFromParent()
        }
        addChild(vc)
        contentArea.embed(vc.view)
        currentChild = vc
    }

    @objc private func sidebarClicked() { onToggleSidebar?() }
    @objc private func tutorClicked() { onToggleTutor?() }
    @objc private func inspectorClicked() { onToggleInspector?() }
    @objc private func counterClicked() { onOpenAnswerSheet?() }
    @objc private func submitClicked() { onRequestSubmitExam?() }
    @objc private func backClicked() { onBack?() }

    @objc private func languageClicked() {
        let menu = NSMenu()
        for mode in QuestionLanguageMode.allCases {
            let item = NSMenuItem(title: mode.displayName, action: #selector(pickLanguage(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = mode.rawValue
            item.state = (mode == currentLanguageMode) ? .on : .off
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: languageButton.bounds.height + 4), in: languageButton)
    }

    @objc private func pickLanguage(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let mode = QuestionLanguageMode(rawValue: raw) else { return }
        onSelectLanguageMode?(mode)
    }
}

private final class ActionLinkButton: NSButton {
    private let handler: () -> Void
    init(title: String, handler: @escaping () -> Void) {
        self.handler = handler
        super.init(frame: .zero)
        self.title = title
        self.target = self
        self.action = #selector(clicked)
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func clicked() { handler() }
}
