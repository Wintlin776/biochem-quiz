import AppKit
import MedQuizCore
import SwiftUI

private struct CatalogColumns {
    let titleX: CGFloat
    let titleWidth: CGFloat
    let stripX: CGFloat
    let stripWidth: CGFloat
    let countX: CGFloat
    let countWidth: CGFloat
    let wrongX: CGFloat
    let wrongWidth: CGFloat
    let dueX: CGFloat
    let dueWidth: CGFloat

    static func compute(width: CGFloat, leadingTextX: CGFloat = 12) -> CatalogColumns {
        let rightEdge = width - 12
        let dueW: CGFloat = 60
        let wrongW: CGFloat = 54
        let countW: CGFloat = 86
        let gap: CGFloat = 14
        let stripW: CGFloat = min(164, max(88, floor(width * 0.19)))

        let dueX = rightEdge - dueW
        let wrongX = dueX - gap - wrongW
        let countX = wrongX - gap - countW
        let stripX = countX - gap - stripW
        let titleW = max(120, stripX - gap - leadingTextX)

        return CatalogColumns(
            titleX: leadingTextX,
            titleWidth: titleW,
            stripX: stripX,
            stripWidth: stripW,
            countX: countX,
            countWidth: countW,
            wrongX: wrongX,
            wrongWidth: wrongW,
            dueX: dueX,
            dueWidth: dueW
        )
    }
}

@MainActor
final class CatalogController: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    weak var owner: StudyWindow?
    private let model: AppModel
    private let course: CourseIndexEntry?

    private enum ChapterFilter: Int {
        case all = 0
        case hasWrong = 1
        case hasDue = 2
    }

    private let contentStack = NSView()

    // Home Overview widgets
    private let kpiStrip = KPIStripView()
    private let pageMetaLabel = NSTextField.desktop("", size: 12.5, color: ClinicalTheme.inkTertiary, digits: true)

    // Course Catalog widgets
    private let courseHeader = NSView()
    private let courseSwatch = NSView()
    private let heading = NSTextField.desktop("", size: 22, weight: .semibold, color: ClinicalTheme.inkPrimary)
    private let summaryStack = NSStackView()
    private let summaryErrorLabel = NSTextField.desktop("", size: 12.5, color: ClinicalTheme.wrong)
    private let primaryBtn = FlatHoverButton(style: .primary, title: "自选练习", symbol: "play.fill", pointSize: 10, weight: .semibold)
    private let secondaryBtn = FlatHoverButton(style: .tonal, title: "模拟自测", symbol: "timer", pointSize: 11.5, weight: .medium)
    private let filterTabStrip = FlatInlineTabStrip(labels: ["全部", "有错题", "待复习"], selectedIndex: 0)

    // Open-Canvas Flat Table (no outer box card)
    private let tableContainer = NSView()
    private let columnHeader = FlatCatalogHeaderView()
    private let table = NSTableView()
    private let scroll = NSScrollView()

    // State
    private var manifest: CourseManifest?
    private var questions: [Question] = []
    private var byChapter: [Int: [Question]] = [:]
    private var records: [String: StudyRecord] = [:]
    private var history: [ExamHistoryEntry] = []
    private var folded = Set<Int>()
    private var chapterFilter: ChapterFilter = .all
    private var rows: [CatalogRow] = []
    private var snapshot: [CourseID: CourseSavedSummary] = [:]
    private var contentHash: String?
    private var loadTask: Task<Void, Never>?
    private var hasLoadedOnce = false

    init(model: AppModel, course: CourseIndexEntry?) {
        self.model = model
        self.course = course
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = ThemedSurfaceView(surface: .canvas)
        view.addSubview(contentStack)
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            contentStack.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            contentStack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            contentStack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
            contentStack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -16)
        ])

        configureTable()

        if course == nil {
            layoutHomeOverview()
        } else {
            layoutCourseCatalog()
        }
        reload()
    }

    private func configureTable() {
        let col = NSTableColumn(identifier: .init("catalog"))
        col.resizingMask = .autoresizingMask
        table.addTableColumn(col)
        table.headerView = nil
        table.style = .plain
        table.intercellSpacing = .zero
        table.selectionHighlightStyle = .none
        table.backgroundColor = .clear
        table.focusRingType = .none
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(openRow)

        scroll.documentView = table
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.borderType = .noBorder

        columnHeader.titleText = course == nil ? "学科" : "章节"

        for sub in [columnHeader, scroll] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            tableContainer.addSubview(sub)
        }
        NSLayoutConstraint.activate([
            columnHeader.topAnchor.constraint(equalTo: tableContainer.topAnchor),
            columnHeader.leadingAnchor.constraint(equalTo: tableContainer.leadingAnchor),
            columnHeader.trailingAnchor.constraint(equalTo: tableContainer.trailingAnchor),
            columnHeader.heightAnchor.constraint(equalToConstant: ClinicalTheme.tableHeaderHeight),

            scroll.topAnchor.constraint(equalTo: columnHeader.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: tableContainer.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: tableContainer.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: tableContainer.bottomAnchor)
        ])
    }

    private func layoutHomeOverview() {
        let pageHeading = NSTextField.desktop("题库总览", size: 22, weight: .semibold, color: ClinicalTheme.inkPrimary)

        let titleRow = NSStackView(views: [pageHeading, NSView(), pageMetaLabel])
        titleRow.orientation = .horizontal
        titleRow.alignment = .lastBaseline

        kpiStrip.onTapMetric = { [weak self] filter in
            guard let self else { return }
            self.model.preferredReviewFilter = filter
            self.owner?.navigate(.review)
        }

        for sub in [titleRow, kpiStrip, tableContainer] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            contentStack.addSubview(sub)
            NSLayoutConstraint.activate([
                sub.leadingAnchor.constraint(equalTo: contentStack.leadingAnchor),
                sub.trailingAnchor.constraint(equalTo: contentStack.trailingAnchor)
            ])
        }

        NSLayoutConstraint.activate([
            titleRow.topAnchor.constraint(equalTo: contentStack.topAnchor),
            titleRow.heightAnchor.constraint(equalToConstant: 30),

            kpiStrip.topAnchor.constraint(equalTo: titleRow.bottomAnchor, constant: 14),
            kpiStrip.heightAnchor.constraint(equalToConstant: 68),

            tableContainer.topAnchor.constraint(equalTo: kpiStrip.bottomAnchor, constant: 16),
            tableContainer.bottomAnchor.constraint(equalTo: contentStack.bottomAnchor)
        ])
    }

    private func layoutCourseCatalog() {
        guard let course else { return }

        courseSwatch.wantsLayer = true
        courseSwatch.layer?.cornerRadius = 5
        courseSwatch.layer?.backgroundColor = ClinicalTheme.swatchNSColor(for: course.id).resolvedCGColor(for: view.effectiveAppearance)

        heading.stringValue = course.name

        summaryStack.orientation = .horizontal
        summaryStack.alignment = .centerY
        summaryStack.spacing = 12
        summaryErrorLabel.isHidden = true

        primaryBtn.labelFont = .systemFont(ofSize: 12.5, weight: .semibold)
        primaryBtn.horizontalPadding = 14
        primaryBtn.target = self
        primaryBtn.action = #selector(practice)

        secondaryBtn.labelFont = .systemFont(ofSize: 12.5, weight: .medium)
        secondaryBtn.horizontalPadding = 14
        secondaryBtn.target = self
        secondaryBtn.action = #selector(exam)

        let titleLeft = NSStackView(views: [courseSwatch, heading])
        titleLeft.orientation = .horizontal
        titleLeft.alignment = .centerY
        titleLeft.spacing = 10

        let actions = NSStackView(views: [secondaryBtn, primaryBtn])
        actions.orientation = .horizontal
        actions.spacing = 8

        filterTabStrip.onSelect = { [weak self] idx in
            self?.chapterFilter = ChapterFilter(rawValue: idx) ?? .all
            self?.filterRows(preserveScroll: nil)
        }

        for sub in [titleLeft, actions, summaryStack, summaryErrorLabel, filterTabStrip] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            courseHeader.addSubview(sub)
        }
        NSLayoutConstraint.activate([
            courseSwatch.widthAnchor.constraint(equalToConstant: 10),
            courseSwatch.heightAnchor.constraint(equalToConstant: 10),

            primaryBtn.heightAnchor.constraint(equalToConstant: 30),
            primaryBtn.widthAnchor.constraint(greaterThanOrEqualToConstant: 92),
            secondaryBtn.heightAnchor.constraint(equalToConstant: 30),
            secondaryBtn.widthAnchor.constraint(greaterThanOrEqualToConstant: 92),

            titleLeft.topAnchor.constraint(equalTo: courseHeader.topAnchor),
            titleLeft.leadingAnchor.constraint(equalTo: courseHeader.leadingAnchor),
            titleLeft.trailingAnchor.constraint(lessThanOrEqualTo: actions.leadingAnchor, constant: -16),

            actions.trailingAnchor.constraint(equalTo: courseHeader.trailingAnchor),
            actions.centerYAnchor.constraint(equalTo: titleLeft.centerYAnchor),

            summaryStack.topAnchor.constraint(equalTo: titleLeft.bottomAnchor, constant: 12),
            summaryStack.leadingAnchor.constraint(equalTo: courseHeader.leadingAnchor),
            summaryStack.trailingAnchor.constraint(lessThanOrEqualTo: filterTabStrip.leadingAnchor, constant: -12),
            summaryStack.heightAnchor.constraint(greaterThanOrEqualToConstant: 20),
            summaryStack.bottomAnchor.constraint(equalTo: courseHeader.bottomAnchor, constant: -4),

            summaryErrorLabel.leadingAnchor.constraint(equalTo: summaryStack.leadingAnchor),
            summaryErrorLabel.centerYAnchor.constraint(equalTo: summaryStack.centerYAnchor),
            summaryErrorLabel.trailingAnchor.constraint(lessThanOrEqualTo: filterTabStrip.leadingAnchor, constant: -12),

            filterTabStrip.trailingAnchor.constraint(equalTo: courseHeader.trailingAnchor),
            filterTabStrip.centerYAnchor.constraint(equalTo: summaryStack.centerYAnchor)
        ])

        for sub in [courseHeader, tableContainer] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            contentStack.addSubview(sub)
            NSLayoutConstraint.activate([
                sub.leadingAnchor.constraint(equalTo: contentStack.leadingAnchor),
                sub.trailingAnchor.constraint(equalTo: contentStack.trailingAnchor)
            ])
        }

        NSLayoutConstraint.activate([
            courseHeader.topAnchor.constraint(equalTo: contentStack.topAnchor),

            tableContainer.topAnchor.constraint(equalTo: courseHeader.bottomAnchor, constant: 12),
            tableContainer.bottomAnchor.constraint(equalTo: contentStack.bottomAnchor)
        ])
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        if let course {
            let app = view.effectiveAppearance
            courseSwatch.layer?.backgroundColor = ClinicalTheme.swatchNSColor(for: course.id).resolvedCGColor(for: app)
            primaryBtn.updateAppearance()
            secondaryBtn.updateAppearance()
        }
        columnHeader.needsLayout = true
    }

    func refreshIfNeeded() {
        if snapshot != model.courseSummaries || contentHash != model.contentIndex?.contentHash {
            reload()
        }
    }

    private func populateCourseSummary(_ s: CourseProgressStats) {
        for v in summaryStack.arrangedSubviews {
            summaryStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        summaryErrorLabel.isHidden = true
        summaryStack.isHidden = false

        let main = NSTextField.desktop("\(s.done.formatted()) / \(s.total.formatted())", size: 12.5, weight: .medium, color: ClinicalTheme.inkSecondary, digits: true)
        main.toolTip = "已练 / 总题"
        summaryStack.addArrangedSubview(main)

        let items: [(Int, String, String, NSColor)] = [
            (s.mastered, "checkmark.circle", "已掌握 \(s.mastered)", ClinicalTheme.correct),
            (s.due, "clock", "待复习 \(s.due)", ClinicalTheme.fuzzy),
            (s.wrong, "xmark.circle", "错题 \(s.wrong)", ClinicalTheme.wrong),
            (s.fuzzy, "questionmark.circle", "模糊 \(s.fuzzy)", ClinicalTheme.fuzzy),
            (s.bookmarked, "bookmark.fill", "收藏 \(s.bookmarked)", ClinicalTheme.bookmark)
        ]

        let app = view.effectiveAppearance
        for (value, symbol, tip, color) in items where value > 0 {
            let group = NSStackView()
            group.orientation = .horizontal
            group.alignment = .centerY
            group.spacing = 3.5
            group.toolTip = tip

            let iv = NSImageView()
            iv.image = NSImage(systemSymbolName: symbol, accessibilityDescription: tip)
            iv.symbolConfiguration = .init(pointSize: 11, weight: .medium)
            iv.contentTintColor = color.resolvedNSColor(for: app)

            let num = NSTextField.desktop("\(value)", size: 12, weight: .medium, color: color, digits: true)
            group.addArrangedSubview(iv)
            group.addArrangedSubview(num)
            summaryStack.addArrangedSubview(group)
        }
    }

    func reload() {
        let savedOrigin = scroll.contentView.bounds.origin
        snapshot = model.courseSummaries
        contentHash = model.contentIndex?.contentHash

        guard let course else {
            let total = model.totalQuestions
            let done = model.totalDone
            let pct = total > 0 ? Int((Double(done) / Double(total) * 100).rounded()) : 0
            pageMetaLabel.stringValue = "\(model.contentIndex?.courses.count ?? 0) 科  ·  \(model.totalChapters) 章  ·  \(total.formatted()) 题"

            kpiStrip.update(
                done: done,
                percent: pct,
                due: model.totalDue,
                wrong: model.totalWrong,
                bookmarked: model.totalBookmarked
            )

            rows = (model.contentIndex?.courses ?? []).map { c in
                let s = snapshot[c.id] ?? CourseSavedSummary()
                return CatalogRow(
                    name: c.name,
                    tooltipText: "\(c.name) · \(c.chapterCount) 章" + (c.bilingual ? " · 中英双语" : ""),
                    isBilingual: c.bilingual,
                    kind: .course(c),
                    done: s.done,
                    mastered: s.mastered,
                    fuzzy: s.fuzzy,
                    wrong: s.wrong,
                    due: s.due,
                    total: c.totalQuestions,
                    tint: ClinicalTheme.swatchNSColor(for: c.id)
                )
            }
            table.reloadData()
            if hasLoadedOnce {
                scroll.contentView.scroll(to: savedOrigin)
                scroll.reflectScrolledClipView(scroll.contentView)
            }
            hasLoadedOnce = true
            return
        }

        loadTask?.cancel()
        loadTask = Task { [weak self] in
            guard let self else { return }
            do {
                let manifest = try model.repository.loadCourseManifest(courseID: course.id)
                let questions = try model.repository.loadAllQuestions(courseID: course.id)
                let saved = try await model.database?.loadRecords(course: course.id) ?? [:]
                let exams = try await model.database?.loadExamHistory(course: course.id) ?? []
                guard !Task.isCancelled else { return }
                self.manifest = manifest
                self.questions = questions
                byChapter = Dictionary(grouping: questions, by: \.chapter)
                records = saved
                history = exams
                let s = QuestionFilterEngine.computeStats(questions: questions, records: records)
                populateCourseSummary(s)
                filterRows(preserveScroll: hasLoadedOnce ? savedOrigin : nil)
                hasLoadedOnce = true
            } catch {
                summaryStack.isHidden = true
                summaryErrorLabel.isHidden = false
                summaryErrorLabel.stringValue = "无法载入学科 · " + error.localizedDescription
            }
        }
    }

    private func filterRows(preserveScroll: NSPoint?) {
        guard let manifest, let course else { return }
        let chapters = manifest.chapters
        let tint = ClinicalTheme.swatchNSColor(for: course.id)

        var next: [CatalogRow] = []
        var previousPart: Int?

        for chapter in chapters {
            let s = QuestionFilterEngine.computeStats(questions: byChapter[chapter.chapter] ?? [], records: records)
            switch chapterFilter {
            case .hasWrong: if s.wrong == 0 { continue }
            case .hasDue: if s.due == 0 { continue }
            case .all: break
            }

            let part = chapter.part ?? 1
            if chapterFilter == .all {
                if part != previousPart, let title = chapter.partTitle, !title.isEmpty {
                    next.append(CatalogRow(name: title, kind: .part(part, folded.contains(part))))
                }
                previousPart = part
                if folded.contains(part) { continue }
            }

            next.append(CatalogRow(
                name: chapter.title,
                kind: .chapter(chapter.chapter),
                done: s.done,
                mastered: s.mastered,
                fuzzy: s.fuzzy,
                wrong: s.wrong,
                due: s.due,
                total: s.total,
                tint: tint
            ))
        }

        rows = next
        table.reloadData()

        if let preserveScroll {
            scroll.contentView.scroll(to: preserveScroll)
            scroll.reflectScrolledClipView(scroll.contentView)
        }
    }

    @objc private func openRow() {
        let idx = table.clickedRow >= 0 ? table.clickedRow : table.selectedRow
        activateRow(at: idx)
    }

    private func activateRow(at index: Int) {
        guard rows.indices.contains(index) else { return }
        let row = rows[index]
        switch row.kind {
        case .course(let c):
            owner?.navigate(.course(c))
        case .part(let p, _):
            if !folded.insert(p).inserted { folded.remove(p) }
            filterRows(preserveScroll: scroll.contentView.bounds.origin)
        case .chapter(let num):
            start(byChapter[num] ?? [], title: row.name)
        case .hit(let hit):
            let chTitle = course.flatMap { model.chapterTitlesByCourse[$0.id]?[hit.chapter] } ?? "第 \(hit.chapter) 章"
            start(byChapter[hit.chapter] ?? [], title: chTitle, target: hit.questionId)
        }
    }

    private func start(_ list: [Question], title: String, target: String? = nil) {
        guard let course, let first = list.first else { return }
        let last = model.lastSessionsByCourse[course.id]?.questionId
        let initial = target ?? list.first(where: { $0.id == last })?.id ?? first.id
        model.onOpenQuiz?(
            GlobalResumeLaunchPayload(course: course, title: title, questions: list, initialQuestionID: initial, records: records),
            target == nil
        )
    }

    @objc private func practice() { start(questions, title: "自选练习") }

    @objc private func exam() {
        guard let course, let manifest else { return }
        model.onOpenExamSetup?(course, manifest, questions, records, history)
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
        switch rows[row].kind {
        case .course: 42
        case .part: 36
        case .chapter: 40
        case .hit: 52
        }
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let id = NSUserInterfaceItemIdentifier("CatalogRowCell")
        let cell = (tableView.makeView(withIdentifier: id, owner: self) as? CatalogRowCell) ?? {
            let c = CatalogRowCell()
            c.identifier = id
            return c
        }()
        cell.populate(rows[row], isLast: row == rows.count - 1)
        return cell
    }
}

private struct CatalogRow {
    enum Kind {
        case course(CourseIndexEntry)
        case part(Int, Bool)
        case chapter(Int)
        case hit(QuestionSearchHit)
    }

    let name: String
    var tooltipText: String? = nil
    var isBilingual = false
    let kind: Kind
    var done = 0
    var mastered = 0
    var fuzzy = 0
    var wrong = 0
    var due = 0
    var total = 0
    var tint: NSColor = ClinicalTheme.accent
}

private final class FlatCatalogHeaderView: NSView {
    var titleText = "章节" { didSet { titleLabel.stringValue = titleText } }
    private let titleLabel = NSTextField.desktop("章节", size: 11.5, weight: .medium, color: ClinicalTheme.inkTertiary)
    private let stripLabel = NSTextField.desktop("掌握分布", size: 11.5, weight: .medium, color: ClinicalTheme.inkTertiary)
    private let countLabel = NSTextField.desktop("已练 / 总题", size: 11.5, weight: .medium, color: ClinicalTheme.inkTertiary)
    private let wrongLabel = NSTextField.desktop("错题", size: 11.5, weight: .medium, color: ClinicalTheme.inkTertiary)
    private let dueLabel = NSTextField.desktop("待复习", size: 11.5, weight: .medium, color: ClinicalTheme.inkTertiary)
    private let bottomLine = NSView()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        bottomLine.wantsLayer = true
        countLabel.alignment = .right
        wrongLabel.alignment = .right
        dueLabel.alignment = .right
        for l in [titleLabel, stripLabel, countLabel, wrongLabel, dueLabel, bottomLine] {
            addSubview(l)
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        let app = effectiveAppearance
        layer?.backgroundColor = NSColor.clear.cgColor
        bottomLine.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
        bottomLine.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 0.5)

        let ink = ClinicalTheme.inkTertiary.resolvedNSColor(for: app)
        for lbl in [titleLabel, stripLabel, countLabel, wrongLabel, dueLabel] {
            lbl.textColor = ink
        }

        let cols = CatalogColumns.compute(width: bounds.width, leadingTextX: 12)
        func place(_ v: NSTextField, x: CGFloat, w: CGFloat) {
            let h = v.intrinsicContentSize.height
            v.frame = NSRect(x: x, y: round((bounds.height - h) / 2), width: w, height: h)
        }
        place(titleLabel, x: cols.titleX, w: cols.titleWidth)
        place(stripLabel, x: cols.stripX, w: cols.stripWidth)
        place(countLabel, x: cols.countX, w: cols.countWidth)
        place(wrongLabel, x: cols.wrongX, w: cols.wrongWidth)
        place(dueLabel, x: cols.dueX, w: cols.dueWidth)
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsLayout = true
    }
}

private final class CatalogRowCell: NSTableCellView {
    private let hoverBg = NSView()
    private let swatch = NSView()
    private let chevron = NSImageView()
    private let titleLabel = NSTextField.desktop("", size: 13.5, weight: .regular, color: ClinicalTheme.inkPrimary)
    private let bilingualIcon = NSImageView()
    private let stripView = ClinicalMasteryStripNSView()
    private let emptyStripDash = NSTextField.desktop("–", size: 12.5, color: ClinicalTheme.inkTertiary)
    private let countLabel = NSTextField.desktop("", size: 12.5, color: ClinicalTheme.inkSecondary, digits: true)
    private let wrongLabel = NSTextField.desktop("", size: 12.5, digits: true)
    private let dueLabel = NSTextField.desktop("", size: 12.5, digits: true)
    private let divider = NSView()

    private var data: CatalogRow?
    private var isLast = false
    private var isHovering = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        hoverBg.wantsLayer = true
        hoverBg.layer?.cornerRadius = 8
        swatch.wantsLayer = true
        swatch.layer?.cornerRadius = 4
        divider.wantsLayer = true
        chevron.imageScaling = .scaleProportionallyDown

        bilingualIcon.image = NSImage(systemSymbolName: "character.bubble", accessibilityDescription: "中英双语")
        bilingualIcon.symbolConfiguration = .init(pointSize: 11, weight: .regular)
        bilingualIcon.imageScaling = .scaleProportionallyDown
        bilingualIcon.toolTip = "中英双语"
        bilingualIcon.isHidden = true

        emptyStripDash.alignment = .left
        countLabel.alignment = .right
        wrongLabel.alignment = .right
        dueLabel.alignment = .right

        for v in [hoverBg, swatch, chevron, titleLabel, bilingualIcon, stripView, emptyStripDash, countLabel, wrongLabel, dueLabel, divider] {
            addSubview(v)
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas where area.owner === self { removeTrackingArea(area) }
        addTrackingArea(NSTrackingArea(
            rect: .zero,
            options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited],
            owner: self
        ))
    }

    override func mouseEntered(with event: NSEvent) {
        isHovering = true
        updateBg()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        updateBg()
    }

    func populate(_ row: CatalogRow, isLast: Bool) {
        self.data = row
        self.isLast = isLast
        toolTip = row.tooltipText ?? row.name
        titleLabel.stringValue = row.name

        let app = effectiveAppearance
        switch row.kind {
        case .part(_, let closed):
            swatch.isHidden = true
            chevron.isHidden = false
            bilingualIcon.isHidden = true
            chevron.image = NSImage(systemSymbolName: closed ? "chevron.right" : "chevron.down", accessibilityDescription: nil)
            chevron.symbolConfiguration = .init(pointSize: 10, weight: .semibold)
            chevron.contentTintColor = ClinicalTheme.inkSecondary.resolvedNSColor(for: app)
            titleLabel.font = .systemFont(ofSize: 12, weight: .semibold)
            titleLabel.textColor = ClinicalTheme.inkSecondary.resolvedNSColor(for: app)
            stripView.isHidden = true
            emptyStripDash.isHidden = true
            countLabel.isHidden = true
            wrongLabel.isHidden = true
            dueLabel.isHidden = true

        case .hit:
            swatch.isHidden = true
            chevron.isHidden = true
            bilingualIcon.isHidden = true
            titleLabel.font = .systemFont(ofSize: 13, weight: .regular)
            titleLabel.textColor = ClinicalTheme.inkPrimary.resolvedNSColor(for: app)
            stripView.isHidden = true
            emptyStripDash.isHidden = true
            countLabel.isHidden = true
            wrongLabel.isHidden = true
            dueLabel.isHidden = true

        case .course:
            swatch.isHidden = false
            swatch.layer?.backgroundColor = row.tint.resolvedCGColor(for: app)
            chevron.isHidden = true
            bilingualIcon.isHidden = !row.isBilingual
            bilingualIcon.contentTintColor = ClinicalTheme.inkTertiary.resolvedNSColor(for: app)
            titleLabel.font = .systemFont(ofSize: 13.5, weight: .medium)
            titleLabel.textColor = ClinicalTheme.inkPrimary.resolvedNSColor(for: app)
            configureStats(row, app: app)

        case .chapter:
            swatch.isHidden = true
            chevron.isHidden = true
            bilingualIcon.isHidden = true
            titleLabel.font = .systemFont(ofSize: 13.5, weight: .regular)
            titleLabel.textColor = ClinicalTheme.inkPrimary.resolvedNSColor(for: app)
            configureStats(row, app: app)
        }

        updateBg()
        needsLayout = true
    }

    private func configureStats(_ row: CatalogRow, app: NSAppearance) {
        if row.done > 0 {
            stripView.isHidden = false
            emptyStripDash.isHidden = true
            stripView.mastered = row.mastered
            stripView.fuzzy = row.fuzzy
            stripView.wrong = row.wrong
            stripView.total = row.total
            stripView.toolTip = "掌握 \(row.mastered) · 模糊 \(row.fuzzy) · 错题 \(row.wrong)"
        } else {
            stripView.isHidden = true
            emptyStripDash.isHidden = false
            emptyStripDash.textColor = ClinicalTheme.inkTertiary.resolvedNSColor(for: app)
            stripView.toolTip = nil
        }
        countLabel.isHidden = false
        wrongLabel.isHidden = false
        dueLabel.isHidden = false
        countLabel.stringValue = "\(row.done.formatted()) / \(row.total.formatted())"
        countLabel.textColor = (row.done > 0 ? ClinicalTheme.inkSecondary : ClinicalTheme.inkTertiary).resolvedNSColor(for: app)
        wrongLabel.stringValue = row.wrong == 0 ? "–" : String(row.wrong)
        wrongLabel.textColor = (row.wrong > 0 ? ClinicalTheme.wrong : ClinicalTheme.inkTertiary).resolvedNSColor(for: app)
        dueLabel.stringValue = row.due == 0 ? "–" : String(row.due)
        dueLabel.textColor = (row.due > 0 ? ClinicalTheme.fuzzy : ClinicalTheme.inkTertiary).resolvedNSColor(for: app)
    }

    private func updateBg() {
        let app = effectiveAppearance
        hoverBg.layer?.backgroundColor = (isHovering ? ClinicalTheme.hoverBg : NSColor.clear).resolvedCGColor(for: app)
        divider.layer?.backgroundColor = ClinicalTheme.hairline.withAlphaComponent(0.65).resolvedCGColor(for: app)
        divider.isHidden = isLast || isHovering
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        if let data { populate(data, isLast: isLast) }
    }

    override func layout() {
        super.layout()
        guard let data else { return }
        hoverBg.frame = bounds.insetBy(dx: 0, dy: 2)

        let leadingTextX: CGFloat = {
            switch data.kind {
            case .course: 32
            case .part: 30
            case .chapter: 30
            case .hit: 12
            }
        }()

        let cols = CatalogColumns.compute(width: bounds.width, leadingTextX: leadingTextX)
        swatch.frame = NSRect(x: 12, y: round(bounds.midY - 4), width: 8, height: 8)
        chevron.frame = NSRect(x: 11, y: round(bounds.midY - 6), width: 12, height: 12)

        switch data.kind {
        case .part, .hit:
            let w = max(120, bounds.width - leadingTextX - 12)
            let h = titleLabel.intrinsicContentSize.height
            titleLabel.frame = NSRect(x: leadingTextX, y: round(bounds.midY - h / 2), width: w, height: h)

        case .course, .chapter:
            let h = titleLabel.intrinsicContentSize.height
            let font = titleLabel.font ?? .systemFont(ofSize: 13.5, weight: .regular)
            if data.isBilingual {
                let maxTitleW = max(80, cols.titleWidth - 22)
                let naturalW = ceil((titleLabel.stringValue as NSString).size(withAttributes: [.font: font]).width) + 4
                let titleW = min(maxTitleW, naturalW)
                titleLabel.frame = NSRect(x: cols.titleX, y: round(bounds.midY - h / 2), width: titleW, height: h)
                bilingualIcon.frame = NSRect(x: cols.titleX + titleW + 5, y: round(bounds.midY - 6.5), width: 13, height: 13)
            } else {
                titleLabel.frame = NSRect(x: cols.titleX, y: round(bounds.midY - h / 2), width: cols.titleWidth, height: h)
            }
            stripView.frame = NSRect(x: cols.stripX, y: round(bounds.midY - 6), width: cols.stripWidth, height: 12)
            let dashH = emptyStripDash.intrinsicContentSize.height
            emptyStripDash.frame = NSRect(x: cols.stripX, y: round(bounds.midY - dashH / 2), width: 20, height: dashH)

            for (v, x, w) in [
                (countLabel, cols.countX, cols.countWidth),
                (wrongLabel, cols.wrongX, cols.wrongWidth),
                (dueLabel, cols.dueX, cols.dueWidth)
            ] {
                let lh = v.intrinsicContentSize.height
                v.frame = NSRect(x: x, y: round(bounds.midY - lh / 2), width: w, height: lh)
            }
        }

        let divX: CGFloat = {
            if case .part = data.kind { return 0 }
            return leadingTextX
        }()
        divider.frame = NSRect(x: divX, y: 0, width: max(0, bounds.width - divX), height: 0.5)
    }
}

private final class KPIStripView: NSView {
    var onTapMetric: ((QuestionStatusFilter) -> Void)?
    private var cells: [KPICellButton] = []
    private var separators: [NSView] = []
    private let bottomLine = NSView()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        bottomLine.wantsLayer = true

        let specs: [(String, QuestionStatusFilter?, String?)] = [
            ("累计已练", nil, nil),
            ("今日待复习", .due, "进入待复习队列"),
            ("待攻克错题", .wrong, "集中攻克错题"),
            ("已收藏题目", .bookmarked, "查看收藏题目")
        ]

        var previous: KPICellButton?
        for spec in specs {
            let cell = KPICellButton(label: spec.0, filter: spec.1, tip: spec.2)
            cell.translatesAutoresizingMaskIntoConstraints = false
            cell.onClick = { [weak self] f in
                if let f { self?.onTapMetric?(f) }
            }
            addSubview(cell)
            NSLayoutConstraint.activate([
                cell.topAnchor.constraint(equalTo: topAnchor),
                cell.bottomAnchor.constraint(equalTo: bottomAnchor)
            ])
            if let previous {
                cell.leadingAnchor.constraint(equalTo: previous.trailingAnchor).isActive = true
                cell.widthAnchor.constraint(equalTo: previous.widthAnchor).isActive = true
            } else {
                cell.leadingAnchor.constraint(equalTo: leadingAnchor).isActive = true
            }
            cells.append(cell)
            previous = cell
        }
        previous?.trailingAnchor.constraint(equalTo: trailingAnchor).isActive = true
        for _ in 0..<(specs.count - 1) {
            let sep = NSView()
            sep.wantsLayer = true
            separators.append(sep)
            addSubview(sep)
        }
        addSubview(bottomLine)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        let app = effectiveAppearance
        layer?.backgroundColor = NSColor.clear.cgColor
        let w = bounds.width / 4
        for (idx, sep) in separators.enumerated() {
            sep.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
            sep.frame = NSRect(x: round(w * CGFloat(idx + 1)), y: 14, width: 0.5, height: max(0, bounds.height - 28))
        }
        bottomLine.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
        bottomLine.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 0.5)
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsLayout = true
    }

    func update(done: Int, percent: Int, due: Int, wrong: Int, bookmarked: Int) {
        cells[0].set(value: done.formatted(), suffix: "\(percent)%", color: ClinicalTheme.inkPrimary, symbol: nil)
        cells[1].set(value: due.formatted(), suffix: nil, color: due > 0 ? ClinicalTheme.fuzzy : ClinicalTheme.inkTertiary, symbol: due == 0 ? ("checkmark.circle", ClinicalTheme.correct) : nil)
        cells[2].set(value: wrong.formatted(), suffix: nil, color: wrong > 0 ? ClinicalTheme.wrong : ClinicalTheme.inkTertiary, symbol: nil)
        cells[3].set(value: bookmarked.formatted(), suffix: nil, color: bookmarked > 0 ? ClinicalTheme.bookmark : ClinicalTheme.inkTertiary, symbol: bookmarked > 0 ? ("bookmark.fill", ClinicalTheme.bookmark) : nil)
    }
}

private final class KPICellButton: NSButton {
    let filter: QuestionStatusFilter?
    var onClick: ((QuestionStatusFilter?) -> Void)?
    private let hoverBg = NSView()
    private let titleLbl = NSTextField.desktop("", size: 11.5, weight: .medium, color: ClinicalTheme.inkSecondary)
    private let valueLbl = NSTextField.desktop("0", size: 22, weight: .semibold, color: ClinicalTheme.inkPrimary, digits: true)
    private let suffixLbl = NSTextField.desktop("", size: 12, color: ClinicalTheme.inkTertiary, digits: true)
    private let stateIcon = NSImageView()
    private let hoverChevron = NSImageView()
    private var currentValueColor: NSColor = ClinicalTheme.inkPrimary
    private var currentIconColor: NSColor = ClinicalTheme.inkTertiary
    private var isHovering = false

    init(label: String, filter: QuestionStatusFilter?, tip: String?) {
        self.filter = filter
        super.init(frame: .zero)
        self.title = ""
        self.isBordered = false
        self.wantsLayer = true
        self.target = self
        self.action = #selector(clicked)
        self.toolTip = tip
        self.setAccessibilityLabel(tip ?? label)

        hoverBg.wantsLayer = true
        hoverBg.layer?.cornerRadius = 8
        addSubview(hoverBg)

        titleLbl.stringValue = label
        stateIcon.imageScaling = .scaleProportionallyDown
        stateIcon.isHidden = true

        hoverChevron.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)
        hoverChevron.symbolConfiguration = .init(pointSize: 10, weight: .semibold)
        hoverChevron.imageScaling = .scaleProportionallyDown
        hoverChevron.isHidden = true

        for v in [titleLbl, valueLbl, suffixLbl, stateIcon, hoverChevron] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }
        NSLayoutConstraint.activate([
            titleLbl.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            titleLbl.topAnchor.constraint(equalTo: topAnchor, constant: 11),

            hoverChevron.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            hoverChevron.centerYAnchor.constraint(equalTo: titleLbl.centerYAnchor),
            hoverChevron.widthAnchor.constraint(equalToConstant: 10),
            hoverChevron.heightAnchor.constraint(equalToConstant: 10),

            valueLbl.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            valueLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 4),

            suffixLbl.leadingAnchor.constraint(equalTo: valueLbl.trailingAnchor, constant: 7),
            suffixLbl.lastBaselineAnchor.constraint(equalTo: valueLbl.lastBaselineAnchor),

            stateIcon.leadingAnchor.constraint(equalTo: valueLbl.trailingAnchor, constant: 6),
            stateIcon.centerYAnchor.constraint(equalTo: valueLbl.centerYAnchor),
            stateIcon.widthAnchor.constraint(equalToConstant: 12),
            stateIcon.heightAnchor.constraint(equalToConstant: 12)
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        hoverBg.frame = bounds.insetBy(dx: 4, dy: 5)
        applyColors()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas where area.owner === self { removeTrackingArea(area) }
        guard filter != nil else { return }
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited], owner: self))
    }

    override func mouseEntered(with event: NSEvent) {
        isHovering = true
        applyColors()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        applyColors()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyColors()
    }

    private func applyColors() {
        let app = effectiveAppearance
        hoverBg.layer?.backgroundColor = (isHovering && filter != nil ? ClinicalTheme.hoverBg : NSColor.clear).resolvedCGColor(for: app)
        hoverChevron.isHidden = !(isHovering && filter != nil)
        hoverChevron.contentTintColor = ClinicalTheme.inkTertiary.resolvedNSColor(for: app)
        titleLbl.textColor = ClinicalTheme.inkSecondary.resolvedNSColor(for: app)
        valueLbl.textColor = currentValueColor.resolvedNSColor(for: app)
        suffixLbl.textColor = ClinicalTheme.inkTertiary.resolvedNSColor(for: app)
        stateIcon.contentTintColor = currentIconColor.resolvedNSColor(for: app)
    }

    func set(value: String, suffix: String?, color: NSColor, symbol: (String, NSColor)?) {
        currentValueColor = color
        valueLbl.stringValue = value
        if let suffix {
            suffixLbl.stringValue = suffix
            suffixLbl.isHidden = false
        } else {
            suffixLbl.isHidden = true
        }
        if let (name, iconColor) = symbol {
            stateIcon.image = NSImage(systemSymbolName: name, accessibilityDescription: nil)
            stateIcon.symbolConfiguration = .init(pointSize: 10.5, weight: .semibold)
            currentIconColor = iconColor
            stateIcon.isHidden = false
        } else {
            stateIcon.isHidden = true
        }
        applyColors()
    }

    @objc private func clicked() { onClick?(filter) }
}
