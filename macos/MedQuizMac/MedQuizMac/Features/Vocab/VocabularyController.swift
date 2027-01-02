import AppKit
import MedQuizCore
import SwiftUI

private struct VocabColumnSpec {
    let key: String
    let title: String
    let weight: CGFloat
    let minWidth: CGFloat
}

private let vocabColumns: [VocabColumnSpec] = [
    .init(key: "w", title: "英文", weight: 0.30, minWidth: 140),
    .init(key: "pos", title: "词性", weight: 0.16, minWidth: 88),
    .init(key: "zh", title: "中文释义", weight: 0.45, minWidth: 180),
    .init(key: "tier", title: "层级", weight: 0.09, minWidth: 48)
]

private func computeVocabColumnFrames(totalWidth: CGFloat) -> [(spec: VocabColumnSpec, x: CGFloat, w: CGFloat)] {
    let padding: CGFloat = 12
    let gap: CGFloat = 12
    let usable = max(320, totalWidth - padding * 2 - gap * CGFloat(vocabColumns.count - 1))
    let totalWeight = vocabColumns.reduce(0) { $0 + $1.weight }
    var x = padding
    return vocabColumns.map { spec in
        let w = max(spec.minWidth, floor(usable * (spec.weight / totalWeight)))
        defer { x += w + gap }
        return (spec, x, w)
    }
}

private func localizedPOSLabel(_ raw: String?) -> String {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return "" }
    switch trimmed.lowercased() {
    case "noun", "n", "n.": return "名词"
    case "verb", "v", "v.": return "动词"
    case "adj", "adj.", "adjective": return "形容词"
    case "adv", "adv.", "adverb": return "副词"
    case "combining_form": return "词根/词缀"
    case "prefix": return "前缀"
    case "suffix": return "后缀"
    case "root": return "词根"
    case "abbr", "abbr.", "abbreviation": return "缩写"
    case "phrase": return "短语"
    default: return trimmed
    }
}

@MainActor
final class VocabularyController: NSViewController, NSTableViewDelegate, NSTableViewDataSource {
    private let model: AppModel
    private let subjectBtn = FlatHoverButton(
        style: .tonal,
        title: "全部学科",
        symbol: "chevron.down",
        pointSize: 8.5,
        weight: .semibold,
        imagePosition: .imageTrailing
    )
    private let tierStrip = FlatInlineTabStrip(labels: ["全部", "核心", "辨识", "拓展"], selectedIndex: 0)
    private let searchBox = FlatSearchBoxView(placeholder: "筛选词条", surface: .canvas)

    private let tableContainer = NSView()
    private let headerBar = VocabFlatHeaderBar()
    private let table = NSTableView()
    private let scroll = NSScrollView()

    private var keys: [String] = []
    private var selectedSubjectIndex = 0
    private var words: [VocabEntry] = []
    private var visible: [VocabEntry] = []
    private var sortKey: String = "w"
    private var sortAscending: Bool = true
    private var selectedTier: String? = nil

    init(model: AppModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = ThemedSurfaceView(surface: .canvas)

        let title = NSTextField.desktop("医学词库", size: 22, weight: .semibold, color: ClinicalTheme.inkPrimary)

        let manifest = model.vocabManifest
        keys = (manifest?.subjects.keys.map { $0 } ?? []).sorted()
        subjectBtn.labelFont = .systemFont(ofSize: 12.5, weight: .medium)
        subjectBtn.horizontalPadding = 10
        subjectBtn.target = self
        subjectBtn.action = #selector(openSubjectMenu)
        subjectBtn.heightAnchor.constraint(equalToConstant: 28).isActive = true

        tierStrip.onSelect = { [weak self] idx in
            self?.selectedTier = switch idx {
            case 1: "core"
            case 2: "recog"
            case 3: "ext"
            default: nil
            }
            self?.applyFilterAndSort()
        }

        searchBox.widthAnchor.constraint(equalToConstant: 214).isActive = true
        searchBox.onTextChange = { [weak self] _ in
            self?.applyFilterAndSort()
        }
        searchBox.onClear = { [weak self] in
            self?.applyFilterAndSort()
        }

        let controls = NSStackView(views: [title, subjectBtn, tierStrip, NSView(), searchBox])
        controls.orientation = .horizontal
        controls.alignment = .centerY
        controls.spacing = 10

        headerBar.sortKey = sortKey
        headerBar.sortAscending = sortAscending
        headerBar.onSort = { [weak self] key in
            guard let self else { return }
            if self.sortKey == key {
                self.sortAscending.toggle()
            } else {
                self.sortKey = key
                self.sortAscending = true
            }
            self.headerBar.sortKey = self.sortKey
            self.headerBar.sortAscending = self.sortAscending
            self.applyFilterAndSort()
        }

        let singleCol = NSTableColumn(identifier: .init("vocabRow"))
        singleCol.resizingMask = .autoresizingMask
        table.addTableColumn(singleCol)
        table.headerView = nil
        table.style = .plain
        table.intercellSpacing = .zero
        table.backgroundColor = .clear
        table.selectionHighlightStyle = .none
        table.focusRingType = .none
        table.rowHeight = 36
        table.delegate = self
        table.dataSource = self
        table.target = self
        table.action = #selector(rowClicked)

        scroll.documentView = table
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.borderType = .noBorder

        for sub in [headerBar, scroll] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            tableContainer.addSubview(sub)
        }
        NSLayoutConstraint.activate([
            headerBar.topAnchor.constraint(equalTo: tableContainer.topAnchor),
            headerBar.leadingAnchor.constraint(equalTo: tableContainer.leadingAnchor),
            headerBar.trailingAnchor.constraint(equalTo: tableContainer.trailingAnchor),
            headerBar.heightAnchor.constraint(equalToConstant: ClinicalTheme.tableHeaderHeight),

            scroll.topAnchor.constraint(equalTo: headerBar.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: tableContainer.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: tableContainer.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: tableContainer.bottomAnchor)
        ])

        for sub in [controls, tableContainer] {
            sub.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(sub)
            NSLayoutConstraint.activate([
                sub.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
                sub.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32)
            ])
        }

        NSLayoutConstraint.activate([
            controls.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            controls.heightAnchor.constraint(equalToConstant: 32),

            tableContainer.topAnchor.constraint(equalTo: controls.bottomAnchor, constant: 14),
            tableContainer.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -16)
        ])

        loadWords()
    }

    @objc private func openSubjectMenu() {
        let menu = NSMenu()
        let manifest = model.vocabManifest
        let allItem = NSMenuItem(title: "全部学科", action: #selector(pickSubject(_:)), keyEquivalent: "")
        allItem.target = self
        allItem.tag = 0
        allItem.state = selectedSubjectIndex == 0 ? .on : .off
        menu.addItem(allItem)
        for (idx, key) in keys.enumerated() {
            let title = manifest?.subjects[key] ?? key
            let item = NSMenuItem(title: title, action: #selector(pickSubject(_:)), keyEquivalent: "")
            item.target = self
            item.tag = idx + 1
            item.state = selectedSubjectIndex == idx + 1 ? .on : .off
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: subjectBtn.bounds.height + 4), in: subjectBtn)
    }

    @objc private func pickSubject(_ sender: NSMenuItem) {
        selectedSubjectIndex = sender.tag
        let manifest = model.vocabManifest
        let title = sender.tag == 0 ? "全部学科" : (manifest?.subjects[keys[sender.tag - 1]] ?? keys[sender.tag - 1])
        subjectBtn.buttonTitle = title
        subjectBtn.invalidateIntrinsicContentSize()
        loadWords()
    }

    @objc private func loadWords() {
        let index = selectedSubjectIndex - 1
        var seen = Set<String>()
        do {
            let targetKeys = index < 0 ? keys : [keys[index]]
            words = try targetKeys
                .flatMap { try model.repository.loadVocabEntries(subject: $0) }
                .filter { seen.insert($0.id).inserted }
            applyFilterAndSort()
        } catch {
            words = []
            visible = []
            searchBox.setPlaceholder("词库加载失败")
            table.reloadData()
        }
    }

    private func applyFilterAndSort() {
        let query = searchBox.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        visible = words.filter { entry in
            if let selectedTier, entry.tier != selectedTier { return false }
            guard !query.isEmpty else { return true }
            return [entry.w, entry.zh ?? "", entry.remark ?? "", entry.en ?? ""].contains {
                $0.localizedCaseInsensitiveContains(query)
            }
        }
        visible.sort { lhs, rhs in
            let res = cellValue(lhs, sortKey).localizedStandardCompare(cellValue(rhs, sortKey))
            return sortAscending ? res == .orderedAscending : res == .orderedDescending
        }
        searchBox.setPlaceholder("筛选 \(visible.count.formatted()) 个词条")
        table.reloadData()
    }

    private func cellValue(_ entry: VocabEntry, _ id: String) -> String {
        switch id {
        case "w": entry.w
        case "pos": localizedPOSLabel(entry.pos)
        case "zh": entry.zh ?? ""
        case "tier": tierLabel(entry.tier)
        default: entry.remark ?? ""
        }
    }

    private func tierLabel(_ tier: String?) -> String {
        switch tier {
        case "core": "核心"
        case "recog": "辨识"
        case "ext": "拓展"
        default: tier ?? ""
        }
    }

    @objc private func rowClicked() {
        let idx = table.clickedRow >= 0 ? table.clickedRow : table.selectedRow
        guard visible.indices.contains(idx) else { return }
        let entry = visible[idx]
        let subjName = entry.subj.flatMap { model.vocabManifest?.subjects[$0] } ?? entry.subj ?? "医学词汇"
        model.onOpenInspector?(.vocab(entry: entry, subjectName: subjName))
        table.reloadData()
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        let idx = table.selectedRow
        guard visible.indices.contains(idx) else { return }
        let entry = visible[idx]
        let subjName = entry.subj.flatMap { model.vocabManifest?.subjects[$0] } ?? entry.subj ?? "医学词汇"
        model.onOpenInspector?(.vocab(entry: entry, subjectName: subjName))
        table.reloadData(forRowIndexes: IndexSet(0..<visible.count), columnIndexes: IndexSet(integer: 0))
    }

    func numberOfRows(in tableView: NSTableView) -> Int { visible.count }

    func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let id = NSUserInterfaceItemIdentifier("VocabRowCell")
        let cell = (tableView.makeView(withIdentifier: id, owner: self) as? VocabRowCell) ?? {
            let c = VocabRowCell()
            c.identifier = id
            return c
        }()
        let entry = visible[row]
        cell.populate(
            word: entry.w,
            pos: localizedPOSLabel(entry.pos),
            zh: entry.zh ?? "",
            tierKey: entry.tier,
            isSelected: tableView.selectedRow == row,
            isLast: row == visible.count - 1
        )
        return cell
    }
}

private final class VocabFlatHeaderBar: NSView {
    var sortKey = "w" { didSet { refreshButtons() } }
    var sortAscending = true { didSet { refreshButtons() } }
    var onSort: ((String) -> Void)?

    private var buttons: [String: NSButton] = [:]
    private let bottomLine = NSView()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        bottomLine.wantsLayer = true
        addSubview(bottomLine)

        for spec in vocabColumns {
            let btn = NSButton()
            btn.isBordered = false
            btn.alignment = spec.key == "tier" ? .center : .left
            btn.imagePosition = .imageTrailing
            btn.imageHugsTitle = true
            btn.target = self
            btn.action = #selector(sortClicked(_:))
            btn.identifier = .init(spec.key)
            buttons[spec.key] = btn
            addSubview(btn)
        }
        refreshButtons()
    }

    required init?(coder: NSCoder) { fatalError() }

    @objc private func sortClicked(_ sender: NSButton) {
        if let key = sender.identifier?.rawValue { onSort?(key) }
    }

    private func refreshButtons() {
        for spec in vocabColumns {
            guard let btn = buttons[spec.key] else { continue }
            let active = sortKey == spec.key
            let color = (active ? ClinicalTheme.inkPrimary : ClinicalTheme.inkTertiary).resolvedNSColor(for: effectiveAppearance)
            btn.attributedTitle = NSAttributedString(
                string: spec.title + (active ? " " : ""),
                attributes: [
                    .font: NSFont.systemFont(ofSize: 11.5, weight: .medium),
                    .foregroundColor: color
                ]
            )
            btn.contentTintColor = color
            btn.image = active
                ? NSImage(systemSymbolName: sortAscending ? "chevron.up" : "chevron.down", accessibilityDescription: nil)
                : nil
            btn.symbolConfiguration = .init(pointSize: 8.5, weight: .bold)
        }
    }

    override func layout() {
        super.layout()
        let app = effectiveAppearance
        layer?.backgroundColor = NSColor.clear.cgColor
        bottomLine.layer?.backgroundColor = ClinicalTheme.hairline.resolvedCGColor(for: app)
        bottomLine.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 0.5)

        for col in computeVocabColumnFrames(totalWidth: bounds.width) {
            buttons[col.spec.key]?.frame = NSRect(x: col.x, y: 0, width: col.w, height: bounds.height)
        }
        refreshButtons()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsLayout = true
    }
}

private final class VocabRowCell: NSTableCellView {
    private let bgPill = NSView()
    private let wordLabel = NSTextField.desktop("", size: 13, weight: .medium, color: ClinicalTheme.inkPrimary)
    private let posLabel = NSTextField.desktop("", size: 12.5, weight: .regular, color: ClinicalTheme.inkSecondary)
    private let zhLabel = NSTextField.desktop("", size: 12.5, weight: .regular, color: ClinicalTheme.inkSecondary)
    private let tierIcon = NSImageView()
    private let divider = NSView()
    private var currentTierKey: String?
    private var isHovering = false
    private var isRowSelected = false
    private var isLast = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        bgPill.wantsLayer = true
        bgPill.layer?.cornerRadius = 8
        tierIcon.imageScaling = .scaleProportionallyDown
        divider.wantsLayer = true

        for v in [bgPill, wordLabel, posLabel, zhLabel, tierIcon, divider] {
            addSubview(v)
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas where area.owner === self { removeTrackingArea(area) }
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited], owner: self))
    }

    override func mouseEntered(with event: NSEvent) {
        isHovering = true
        applyBg()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        applyBg()
    }

    func populate(word: String, pos: String, zh: String, tierKey: String?, isSelected: Bool, isLast: Bool) {
        self.currentTierKey = tierKey
        self.isRowSelected = isSelected
        self.isLast = isLast

        wordLabel.stringValue = word
        wordLabel.toolTip = word
        posLabel.stringValue = pos
        zhLabel.stringValue = zh
        zhLabel.toolTip = zh

        let (symbol, tip): (String, String) = switch tierKey {
        case "core": ("circle.fill", "核心")
        case "recog": ("circle.lefthalf.filled", "辨识")
        case "ext": ("circle", "拓展")
        default: ("", "")
        }
        if symbol.isEmpty {
            tierIcon.isHidden = true
            tierIcon.toolTip = nil
        } else {
            tierIcon.isHidden = false
            tierIcon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: tip)
            tierIcon.symbolConfiguration = .init(pointSize: 8, weight: .semibold)
            tierIcon.toolTip = tip
        }

        applyBg()
        needsLayout = true
    }

    private func applyBg() {
        let app = effectiveAppearance
        let bg: NSColor = isRowSelected
            ? ClinicalTheme.selectedRowBg
            : (isHovering ? ClinicalTheme.hoverBg : .clear)
        bgPill.layer?.backgroundColor = bg.resolvedCGColor(for: app)
        wordLabel.textColor = ClinicalTheme.inkPrimary.resolvedNSColor(for: app)
        posLabel.textColor = ClinicalTheme.inkSecondary.resolvedNSColor(for: app)
        zhLabel.textColor = ClinicalTheme.inkSecondary.resolvedNSColor(for: app)
        let tierColor: NSColor = switch currentTierKey {
        case "core": ClinicalTheme.accent
        case "recog": ClinicalTheme.inkSecondary
        default: ClinicalTheme.inkTertiary
        }
        tierIcon.contentTintColor = tierColor.resolvedNSColor(for: app)
        divider.layer?.backgroundColor = ClinicalTheme.hairline.withAlphaComponent(0.6).resolvedCGColor(for: app)
        divider.isHidden = isLast || isHovering || isRowSelected
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyBg()
    }

    override func layout() {
        super.layout()
        bgPill.frame = bounds.insetBy(dx: 0, dy: 2)
        let frames = computeVocabColumnFrames(totalWidth: bounds.width)
        let labels = [wordLabel, posLabel, zhLabel]
        for (idx, lbl) in labels.enumerated() where frames.indices.contains(idx) {
            let col = frames[idx]
            let h = lbl.intrinsicContentSize.height
            lbl.frame = NSRect(x: col.x, y: round((bounds.height - h) / 2), width: col.w, height: h)
        }
        if frames.indices.contains(3) {
            let col = frames[3]
            tierIcon.frame = NSRect(x: round(col.x + (col.w - 10) / 2), y: round(bounds.midY - 5), width: 10, height: 10)
        }
        divider.frame = NSRect(x: 12, y: 0, width: max(0, bounds.width - 12), height: 0.5)
    }
}

struct VocabDetailInspectorView: View {
    @Environment(\.macQuestionTypography) private var typography
    let entry: VocabEntry
    let subjectName: String
    @State private var copied = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(entry.w)
                            .font(typography.font(size: 24, isBold: true, script: .english))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                            .textSelection(.enabled)
                        Spacer()
                        Button {
                            let payload = "\(entry.w)  \(entry.zh ?? "")"
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(payload, forType: .string)
                            copied = true
                            Task {
                                try? await Task.sleep(for: .seconds(1.5))
                                copied = false
                            }
                        } label: {
                            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 12, weight: .medium))
                                .frame(width: 28, height: 28)
                                .foregroundStyle(copied ? ClinicalTheme.correctColor : ClinicalTheme.inkSecondaryColor)
                        }
                        .buttonStyle(.plain)
                        .help(copied ? "已复制" : "复制词条")
                        .accessibilityLabel("复制词条")
                    }

                    HStack(spacing: 8) {
                        if let ipa = entry.ipa, !ipa.isEmpty {
                            Text("/\(ipa)/")
                                .font(.system(size: 13, design: .monospaced))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                                .textSelection(.enabled)
                        }
                        let posText = localizedPOSLabel(entry.pos)
                        if !posText.isEmpty {
                            Text(posText)
                                .font(.system(size: 11.5, weight: .semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                        if let tier = entry.tier {
                            let label = ["core": "核心", "recog": "辨识", "ext": "拓展"][tier] ?? tier
                            Text(label)
                                .font(.system(size: 11.5, weight: .semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(ClinicalTheme.accentSoftColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                .foregroundStyle(ClinicalTheme.accentColor)
                        }
                    }
                }

                ClinicalHairline()

                VStack(alignment: .leading, spacing: 6) {
                    detailLabel("中文释义")
                    Text(entry.zh ?? "—")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                        .textSelection(.enabled)
                }

                if let en = entry.en, !en.isEmpty, en != entry.w {
                    VStack(alignment: .leading, spacing: 6) {
                        detailLabel("英文说明")
                        Text(en)
                            .font(typography.font(size: 14, script: .english))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                            .textSelection(.enabled)
                    }
                }

                if let remark = entry.remark, !remark.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        detailLabel("备注")
                        Text(remark)
                            .font(.system(size: 13))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                            .textSelection(.enabled)
                    }
                }

                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        detailLabel("所属学科")
                        Text(subjectName)
                            .font(.system(size: 12.5))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    }
                    if let diff = entry.diff, diff > 0 {
                        VStack(alignment: .leading, spacing: 4) {
                            detailLabel("难度")
                            HStack(spacing: 3) {
                                ForEach(1...5, id: \.self) { i in
                                    Circle()
                                        .fill(i <= diff ? ClinicalTheme.accentColor : ClinicalTheme.trackColor)
                                        .frame(width: 6, height: 6)
                                }
                            }
                        }
                    }
                }

                if let tags = entry.tags, !tags.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        detailLabel("标签")
                        HStack(spacing: 6) {
                            ForEach(tags, id: \.self) { tag in
                                Text(tag)
                                    .font(.system(size: 11.5))
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                            }
                        }
                    }
                }
            }
            .padding(18)
        }
        .background(ClinicalTheme.railColor)
    }

    private func detailLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(ClinicalTheme.inkTertiaryColor)
    }
}
