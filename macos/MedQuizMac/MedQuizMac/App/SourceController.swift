import AppKit
import MedQuizCore
import SwiftUI

final class DraggableChromeView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    var onDoubleClick: (() -> Void)?
    var onAppearanceChanged: (() -> Void)?

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            onDoubleClick?()
            return
        }
        super.mouseDown(with: event)
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        onAppearanceChanged?()
    }
}

@MainActor
final class SourceController: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    var selectPage: ((Destination) -> Void)?
    var onToggleCollapse: (() -> Void)?
    var onSearchQueryChanged: ((String) -> Void)?
    var onSearchCleared: (() -> Void)?
    var onSyncClicked: (() -> Void)?

    private enum RailRow: Equatable {
        case header(String)
        case destination(Destination)
    }

    private let headerBar = DraggableChromeView()
    private let wordmark = NSTextField(labelWithString: "MedQuiz")
    private let collapseButton = FlatHoverButton(
        style: .railGhost,
        symbol: "sidebar.leading",
        pointSize: 13,
        weight: .medium,
        accessibilityDescription: "收起导航栏"
    )
    private let resumeRow = RailResumeRowView()
    private let searchBox = FlatSearchBoxView(placeholder: "搜索题目…", shortcutHint: "⌘K", surface: .rail)
    private let table = NSTableView()
    private let scroll = NSScrollView()
    private let footerDivider = NSView()
    private let syncBtn = FlatHoverButton(
        style: .railGhost,
        symbol: "arrow.triangle.2.circlepath",
        pointSize: 13,
        weight: .medium,
        accessibilityDescription: "同步学习进度"
    )
    private let settingsBtn = FlatHoverButton(
        style: .railGhost,
        symbol: "gearshape",
        pointSize: 13,
        weight: .medium,
        accessibilityDescription: "设置"
    )
    private let syncDot = NSView()

    private var rows: [RailRow] = []
    private var selectedDestination: Destination = .home
    private var summaries: [CourseID: CourseSavedSummary] = [:]
    private weak var model: AppModel?

    override func loadView() {
        let root = RailBackgroundView(frame: NSRect(x: 0, y: 0, width: 236, height: 800))
        root.onAppearanceChanged = { [weak self] in
            self?.refreshDynamicColors()
        }
        view = root

        headerBar.onDoubleClick = { [weak self] in self?.view.window?.performZoom(nil) }

        wordmark.font = .systemFont(ofSize: 12.5, weight: .semibold)
        wordmark.textColor = ClinicalTheme.railInkSecondary

        collapseButton.target = self
        collapseButton.action = #selector(collapseClicked)
        collapseButton.toolTip = "收起导航栏 (⌃⌘S)"

        headerBar.addSubview(wordmark)
        headerBar.addSubview(collapseButton)
        wordmark.translatesAutoresizingMaskIntoConstraints = false
        collapseButton.translatesAutoresizingMaskIntoConstraints = false

        resumeRow.onClick = { [weak self] in self?.resumeClicked() }
        resumeRow.toolTip = "继续上次学习 (⇧⌘R)"

        searchBox.onTextChange = { [weak self] query in
            guard let self else { return }
            self.model?.globalSearchQuery = query
            if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                self.onSearchCleared?()
            } else {
                self.onSearchQueryChanged?(query)
            }
        }
        searchBox.onClear = { [weak self] in
            self?.model?.globalSearchQuery = ""
            self?.onSearchCleared?()
        }

        let column = NSTableColumn(identifier: .init("rail"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = .clear
        table.selectionHighlightStyle = .none
        table.intercellSpacing = NSSize(width: 0, height: 2)
        table.focusRingType = .none
        table.delegate = self
        table.dataSource = self
        table.target = self
        table.action = #selector(choose)

        scroll.drawsBackground = false
        scroll.documentView = table
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.borderType = .noBorder

        footerDivider.wantsLayer = true

        syncBtn.target = self
        syncBtn.action = #selector(syncClicked)
        syncBtn.toolTip = "同步学习进度 (⌘R)"
        syncBtn.setAccessibilityLabel("同步学习进度")

        settingsBtn.target = self
        settingsBtn.action = #selector(settingsClicked)
        settingsBtn.toolTip = "设置 (⌘,)"
        settingsBtn.setAccessibilityLabel("设置")

        syncDot.wantsLayer = true
        syncDot.layer?.cornerRadius = 3.5
        syncDot.layer?.borderWidth = 1.0

        let syncContainer = NSView()
        syncContainer.translatesAutoresizingMaskIntoConstraints = false
        syncBtn.translatesAutoresizingMaskIntoConstraints = false
        syncDot.translatesAutoresizingMaskIntoConstraints = false
        syncContainer.addSubview(syncBtn)
        syncContainer.addSubview(syncDot)

        let utilRow = NSStackView(views: [syncContainer, NSView(), settingsBtn])
        utilRow.orientation = .horizontal
        utilRow.alignment = .centerY
        utilRow.spacing = 4

        for v in [headerBar, resumeRow, searchBox, scroll, footerDivider, utilRow] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }

        NSLayoutConstraint.activate([
            headerBar.topAnchor.constraint(equalTo: view.topAnchor),
            headerBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerBar.heightAnchor.constraint(equalToConstant: ClinicalTheme.headerHeight),

            wordmark.leadingAnchor.constraint(equalTo: headerBar.leadingAnchor, constant: 92),
            wordmark.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),

            collapseButton.trailingAnchor.constraint(equalTo: headerBar.trailingAnchor, constant: -10),
            collapseButton.centerYAnchor.constraint(equalTo: headerBar.centerYAnchor),
            collapseButton.widthAnchor.constraint(equalToConstant: 28),
            collapseButton.heightAnchor.constraint(equalToConstant: 28),

            resumeRow.topAnchor.constraint(equalTo: headerBar.bottomAnchor, constant: 4),
            resumeRow.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            resumeRow.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            resumeRow.heightAnchor.constraint(equalToConstant: 44),

            searchBox.topAnchor.constraint(equalTo: resumeRow.bottomAnchor, constant: 8),
            searchBox.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 10),
            searchBox.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -10),

            scroll.topAnchor.constraint(equalTo: searchBox.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: footerDivider.topAnchor, constant: -6),

            footerDivider.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            footerDivider.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            footerDivider.heightAnchor.constraint(equalToConstant: 0.5),
            footerDivider.bottomAnchor.constraint(equalTo: utilRow.topAnchor, constant: -8),

            syncContainer.widthAnchor.constraint(equalToConstant: 28),
            syncContainer.heightAnchor.constraint(equalToConstant: 28),

            syncBtn.leadingAnchor.constraint(equalTo: syncContainer.leadingAnchor),
            syncBtn.trailingAnchor.constraint(equalTo: syncContainer.trailingAnchor),
            syncBtn.topAnchor.constraint(equalTo: syncContainer.topAnchor),
            syncBtn.bottomAnchor.constraint(equalTo: syncContainer.bottomAnchor),

            syncDot.widthAnchor.constraint(equalToConstant: 7),
            syncDot.heightAnchor.constraint(equalToConstant: 7),
            syncDot.topAnchor.constraint(equalTo: syncContainer.topAnchor, constant: 3),
            syncDot.trailingAnchor.constraint(equalTo: syncContainer.trailingAnchor, constant: -3),

            utilRow.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 10),
            utilRow.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -10),
            utilRow.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -10),
            utilRow.heightAnchor.constraint(equalToConstant: 28),

            settingsBtn.widthAnchor.constraint(equalToConstant: 28),
            settingsBtn.heightAnchor.constraint(equalToConstant: 28)
        ])

        refreshDynamicColors()
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        refreshDynamicColors()
    }

    private func refreshDynamicColors() {
        let app = view.effectiveAppearance
        wordmark.textColor = ClinicalTheme.railInkSecondary.resolvedNSColor(for: app)
        footerDivider.layer?.backgroundColor = ClinicalTheme.railBorder.resolvedCGColor(for: app)
        updateSyncDotColor()
        collapseButton.updateAppearance()
        syncBtn.updateAppearance()
        settingsBtn.updateAppearance()
        resumeRow.refreshAppearance()
    }

    func configure(_ model: AppModel) {
        self.model = model
        _ = view
    }

    func focusSearchField() {
        _ = view
        searchBox.focus()
    }

    func setSearchText(_ text: String, notify: Bool = false) {
        _ = view
        if searchBox.stringValue != text {
            searchBox.stringValue = text
        }
        if notify {
            model?.globalSearchQuery = text
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { onSearchCleared?() } else { onSearchQueryChanged?(text) }
        }
    }

    func update(_ model: AppModel, selection: Destination) {
        self.model = model
        if searchBox.stringValue != model.globalSearchQuery {
            searchBox.stringValue = model.globalSearchQuery
        }

        let courseRows = (model.contentIndex?.courses ?? []).map { RailRow.destination(.course($0)) }
        let nextRows: [RailRow] = [
            .destination(.home),
            .destination(.review),
            .destination(.analytics),
            .destination(.forum),
            .destination(.vocab),
            .header("学科")
        ] + courseRows

        let selectionChanged = selectedDestination != selection
        let summariesChanged = summaries != model.courseSummaries
        selectedDestination = selection
        summaries = model.courseSummaries

        if nextRows != rows || summariesChanged || selectionChanged {
            rows = nextRows
            table.reloadData()
        }

        if let target = model.activeResumeTarget {
            let prefix = target.hasHistory ? "继续" : "开始"
            resumeRow.configure(
                title: "\(prefix) · \(target.course.shortName)",
                subtitle: target.chapterTitle,
                enabled: true
            )
        } else {
            resumeRow.configure(title: "题库加载中…", subtitle: "", enabled: false)
        }

        updateSyncDotColor()
        let isSettings = (selection == .settings)
        settingsBtn.isActiveState = isSettings
        settingsBtn.image = NSImage(systemSymbolName: isSettings ? "gearshape.fill" : "gearshape", accessibilityDescription: "设置")
        settingsBtn.updateAppearance()
    }

    private func updateSyncDotColor() {
        let app = view.effectiveAppearance
        syncDot.layer?.borderColor = ClinicalTheme.railBg.resolvedCGColor(for: app)
        guard let model else {
            syncDot.layer?.backgroundColor = ClinicalTheme.railInkMuted.resolvedCGColor(for: app)
            return
        }
        if model.isSignedIn {
            switch model.cloudSyncState {
            case .failed:
                syncDot.layer?.backgroundColor = ClinicalTheme.wrong.resolvedCGColor(for: app)
                syncBtn.image = NSImage(systemSymbolName: "exclamationmark.arrow.triangle.2.circlepath", accessibilityDescription: "同步异常")
                syncBtn.inactiveIconTintColor = ClinicalTheme.wrong
                syncBtn.toolTip = "同步异常，点击重试 (⌘R)"
            case .syncing, .verifying:
                syncDot.layer?.backgroundColor = ClinicalTheme.fuzzy.resolvedCGColor(for: app)
                syncBtn.image = NSImage(systemSymbolName: "arrow.triangle.2.circlepath", accessibilityDescription: "正在同步")
                syncBtn.inactiveIconTintColor = nil
                syncBtn.toolTip = "正在同步…"
            default:
                syncDot.layer?.backgroundColor = ClinicalTheme.correct.resolvedCGColor(for: app)
                syncBtn.image = NSImage(systemSymbolName: "arrow.triangle.2.circlepath", accessibilityDescription: "同步学习进度")
                syncBtn.inactiveIconTintColor = nil
                syncBtn.toolTip = "已绑定云同步 · 点击同步 (⌘R)"
            }
        } else {
            syncDot.layer?.backgroundColor = ClinicalTheme.railInkMuted.resolvedCGColor(for: app)
            syncBtn.image = NSImage(systemSymbolName: "arrow.triangle.2.circlepath", accessibilityDescription: "前往设置绑定口令")
            syncBtn.inactiveIconTintColor = nil
            syncBtn.toolTip = "仅本地模式（点击前往设置绑定口令）"
        }
        syncBtn.updateAppearance()
    }

    @objc private func collapseClicked() { onToggleCollapse?() }
    private func resumeClicked() { model?.openActiveResumeSession() }
    @objc private func syncClicked() { onSyncClicked?() }
    @objc private func settingsClicked() { selectPage?(.settings) }

    @objc private func choose() {
        let index = table.clickedRow >= 0 ? table.clickedRow : table.selectedRow
        guard rows.indices.contains(index), case .destination(let dest) = rows[index] else { return }
        selectPage?(dest)
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool {
        if case .destination = rows[row] { return true }
        return false
    }

    func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
        switch rows[row] {
        case .header: 28
        case .destination: 30
        }
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        switch rows[row] {
        case .header(let title):
            let id = NSUserInterfaceItemIdentifier("RailHeaderCell")
            let cell = (tableView.makeView(withIdentifier: id, owner: self) as? RailHeaderCell) ?? {
                let c = RailHeaderCell()
                c.identifier = id
                return c
            }()
            cell.setTitle(title)
            return cell

        case .destination(let dest):
            let id = NSUserInterfaceItemIdentifier("RailRowCell")
            let cell = (tableView.makeView(withIdentifier: id, owner: self) as? RailRowCell) ?? {
                let c = RailRowCell()
                c.identifier = id
                return c
            }()
            var badge: String?
            var badgeIsAlert = false
            switch dest {
            case .review:
                let due = model?.totalDue ?? 0
                if due > 0 {
                    badge = due > 99 ? "99+" : "\(due)"
                    badgeIsAlert = true
                }
            case .course(let c):
                let done = summaries[c.id]?.done ?? 0
                if done > 0 && c.totalQuestions > 0 {
                    let pct = max(1, Int((Double(done) / Double(c.totalQuestions) * 100).rounded()))
                    badge = "\(pct)%"
                }
            default:
                break
            }
            cell.configure(dest: dest, active: dest == selectedDestination, badge: badge, badgeIsAlert: badgeIsAlert)
            return cell
        }
    }
}

private final class RailBackgroundView: NSView {
    var onAppearanceChanged: (() -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        updateColors()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
        onAppearanceChanged?()
    }

    private func updateColors() {
        layer?.backgroundColor = ClinicalTheme.railBg.resolvedCGColor(for: effectiveAppearance)
    }
}

private final class RailResumeRowView: NSControl {
    var onClick: (() -> Void)?

    private let iconWrap = NSView()
    private let iconView = NSImageView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let subtitleLabel = NSTextField(labelWithString: "")
    private var isHovering = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = ClinicalTheme.controlRadius
        layer?.masksToBounds = true

        iconWrap.wantsLayer = true
        iconWrap.layer?.cornerRadius = 12

        iconView.image = NSImage(systemSymbolName: "play.fill", accessibilityDescription: nil)
        iconView.symbolConfiguration = .init(pointSize: 9.5, weight: .bold)
        iconView.imageScaling = .scaleProportionallyDown

        titleLabel.font = .systemFont(ofSize: 13, weight: .medium)
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.maximumNumberOfLines = 1
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        subtitleLabel.font = .systemFont(ofSize: 11, weight: .regular)
        subtitleLabel.lineBreakMode = .byTruncatingTail
        subtitleLabel.maximumNumberOfLines = 1
        subtitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        iconWrap.addSubview(iconView)
        for v in [iconWrap, iconView, titleLabel, subtitleLabel] {
            v.translatesAutoresizingMaskIntoConstraints = false
        }
        addSubview(iconWrap)
        addSubview(titleLabel)
        addSubview(subtitleLabel)

        NSLayoutConstraint.activate([
            iconWrap.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            iconWrap.centerYAnchor.constraint(equalTo: centerYAnchor),
            iconWrap.widthAnchor.constraint(equalToConstant: 24),
            iconWrap.heightAnchor.constraint(equalToConstant: 24),

            iconView.centerXAnchor.constraint(equalTo: iconWrap.centerXAnchor, constant: 1),
            iconView.centerYAnchor.constraint(equalTo: iconWrap.centerYAnchor),
            iconView.widthAnchor.constraint(equalToConstant: 10),
            iconView.heightAnchor.constraint(equalToConstant: 10),

            titleLabel.leadingAnchor.constraint(equalTo: iconWrap.trailingAnchor, constant: 9),
            titleLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            titleLabel.topAnchor.constraint(equalTo: topAnchor, constant: 7),

            subtitleLabel.leadingAnchor.constraint(equalTo: iconWrap.trailingAnchor, constant: 9),
            subtitleLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 1)
        ])

        refreshAppearance()
    }

    required init?(coder: NSCoder) { fatalError() }

    func configure(title: String, subtitle: String, enabled: Bool) {
        titleLabel.stringValue = title
        subtitleLabel.stringValue = subtitle
        isEnabled = enabled
        alphaValue = enabled ? 1.0 : 0.50
        refreshAppearance()
    }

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
        refreshAppearance()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        refreshAppearance()
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        layer?.opacity = 0.78
        let upEvent = window?.nextEvent(matching: [.leftMouseUp, .leftMouseDragged], until: .distantFuture, inMode: .eventTracking, dequeue: true)
        layer?.opacity = 1.0
        if upEvent?.type == .leftMouseUp {
            let loc = convert(upEvent?.locationInWindow ?? .zero, from: nil)
            if bounds.contains(loc) { onClick?() }
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        refreshAppearance()
    }

    func refreshAppearance() {
        let app = effectiveAppearance
        layer?.backgroundColor = (isHovering && isEnabled ? ClinicalTheme.railHover : NSColor.clear).resolvedCGColor(for: app)
        iconWrap.layer?.backgroundColor = ClinicalTheme.accentSoft.resolvedCGColor(for: app)
        iconView.contentTintColor = ClinicalTheme.accent.resolvedNSColor(for: app)
        titleLabel.textColor = ClinicalTheme.railInkPrimary.resolvedNSColor(for: app)
        subtitleLabel.textColor = ClinicalTheme.railInkMuted.resolvedNSColor(for: app)
    }
}

private final class RailHeaderCell: NSTableCellView {
    private let label = NSTextField(labelWithString: "")
    private var headerTitle = ""

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        label.font = .systemFont(ofSize: 11, weight: .medium)
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -3)
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func setTitle(_ text: String) {
        headerTitle = text
        label.stringValue = text
        applyColors()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyColors()
    }

    private func applyColors() {
        label.textColor = ClinicalTheme.railInkMuted.resolvedNSColor(for: effectiveAppearance)
    }
}

private final class RailRowCell: NSTableCellView {
    private let icon = NSImageView()
    private let titleField = NSTextField(labelWithString: "")
    private let badgeField = NSTextField(labelWithString: "")
    private let badgeBg = NSView()
    private let pillBg = NSView()

    private var currentDest: Destination?
    private var isActive = false
    private var isHovering = false
    private var currentBadge: String?
    private var badgeIsAlert = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        pillBg.wantsLayer = true
        pillBg.layer?.cornerRadius = ClinicalTheme.controlRadius

        icon.imageScaling = .scaleProportionallyDown
        titleField.lineBreakMode = .byTruncatingTail
        titleField.maximumNumberOfLines = 1
        titleField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        badgeBg.wantsLayer = true
        badgeBg.layer?.cornerRadius = 4
        badgeField.alignment = .center
        badgeField.font = .monospacedDigitSystemFont(ofSize: 11, weight: .medium)

        for v in [pillBg, icon, titleField, badgeBg, badgeField] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }

        NSLayoutConstraint.activate([
            pillBg.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            pillBg.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            pillBg.topAnchor.constraint(equalTo: topAnchor, constant: 1),
            pillBg.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -1),

            icon.leadingAnchor.constraint(equalTo: pillBg.leadingAnchor, constant: 10),
            icon.centerYAnchor.constraint(equalTo: centerYAnchor),
            icon.widthAnchor.constraint(equalToConstant: 16),
            icon.heightAnchor.constraint(equalToConstant: 16),

            titleField.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 9),
            titleField.trailingAnchor.constraint(lessThanOrEqualTo: badgeBg.leadingAnchor, constant: -6),
            titleField.centerYAnchor.constraint(equalTo: centerYAnchor),

            badgeBg.trailingAnchor.constraint(equalTo: pillBg.trailingAnchor, constant: -8),
            badgeBg.centerYAnchor.constraint(equalTo: centerYAnchor),
            badgeBg.heightAnchor.constraint(equalToConstant: 18),

            badgeField.leadingAnchor.constraint(equalTo: badgeBg.leadingAnchor, constant: 5),
            badgeField.trailingAnchor.constraint(equalTo: badgeBg.trailingAnchor, constant: -5),
            badgeField.centerYAnchor.constraint(equalTo: badgeBg.centerYAnchor)
        ])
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
        updateColors()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        updateColors()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    func configure(dest: Destination, active: Bool, badge: String?, badgeIsAlert: Bool) {
        self.currentDest = dest
        self.isActive = active
        self.currentBadge = badge
        self.badgeIsAlert = badgeIsAlert

        titleField.stringValue = dest.shortTitle
        titleField.font = .systemFont(ofSize: 13, weight: active ? .medium : .regular)

        if case .course = dest {
            icon.image = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: nil)
            icon.symbolConfiguration = .init(pointSize: 7.5, weight: .semibold)
        } else {
            icon.image = NSImage(systemSymbolName: dest.symbol, accessibilityDescription: nil)
            icon.symbolConfiguration = .init(pointSize: 13.5, weight: active ? .medium : .regular)
        }

        if let badge {
            badgeField.stringValue = badge
            badgeBg.isHidden = false
            badgeField.isHidden = false
        } else {
            badgeBg.isHidden = true
            badgeField.isHidden = true
        }

        updateColors()
    }

    private func updateColors() {
        let app = effectiveAppearance
        if isActive {
            pillBg.layer?.backgroundColor = ClinicalTheme.railActiveBg.resolvedCGColor(for: app)
        } else if isHovering {
            pillBg.layer?.backgroundColor = ClinicalTheme.railHover.resolvedCGColor(for: app)
        } else {
            pillBg.layer?.backgroundColor = NSColor.clear.cgColor
        }

        titleField.textColor = (isActive ? ClinicalTheme.railActiveInk : ClinicalTheme.railInkPrimary).resolvedNSColor(for: app)

        if case .course(let c) = currentDest {
            icon.contentTintColor = ClinicalTheme.swatchNSColor(for: c.id).resolvedNSColor(for: app)
        } else {
            icon.contentTintColor = (isActive ? ClinicalTheme.railActiveInk : ClinicalTheme.railInkSecondary).resolvedNSColor(for: app)
        }

        if currentBadge != nil {
            if badgeIsAlert {
                badgeBg.layer?.backgroundColor = ClinicalTheme.railBadgeAmberBg.resolvedCGColor(for: app)
                badgeField.textColor = ClinicalTheme.railBadgeAmberInk.resolvedNSColor(for: app)
            } else {
                badgeBg.layer?.backgroundColor = NSColor.clear.cgColor
                badgeField.textColor = (isActive ? ClinicalTheme.railInkSecondary : ClinicalTheme.railInkMuted).resolvedNSColor(for: app)
            }
        }
    }
}
