import AppKit
import SwiftUI

typealias QuizImage = NSImage

extension NSColor {
    static var systemBackground: NSColor { ClinicalTheme.paperBg }
    static var secondarySystemBackground: NSColor { ClinicalTheme.canvasBg }
    static var tertiarySystemBackground: NSColor { ClinicalTheme.subtleBg }
    static var secondarySystemGroupedBackground: NSColor { ClinicalTheme.paperBg }
    static var tertiarySystemGroupedBackground: NSColor { ClinicalTheme.subtleBg }
    static var tertiarySystemFill: NSColor { ClinicalTheme.subtleBg }
    static var separator: NSColor { ClinicalTheme.hairline }
}

extension Image {
    init(quizImage: QuizImage) {
        self.init(nsImage: quizImage)
    }
}

extension NSView {
    func embed(_ child: NSView, inset: CGFloat = 0) {
        child.translatesAutoresizingMaskIntoConstraints = false
        addSubview(child)
        NSLayoutConstraint.activate([
            child.leadingAnchor.constraint(equalTo: leadingAnchor, constant: inset),
            child.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -inset),
            child.topAnchor.constraint(equalTo: topAnchor, constant: inset),
            child.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -inset)
        ])
    }
}

extension NSTextField {
    static func desktop(
        _ text: String,
        size: CGFloat = 13,
        weight: NSFont.Weight = .regular,
        color: NSColor = ClinicalTheme.inkPrimary,
        digits: Bool = false
    ) -> NSTextField {
        let field = NSTextField(labelWithString: text)
        field.font = digits
            ? .monospacedDigitSystemFont(ofSize: size, weight: weight)
            : .systemFont(ofSize: size, weight: weight)
        field.textColor = color
        field.lineBreakMode = .byTruncatingTail
        field.maximumNumberOfLines = 1
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }
}

// MARK: - Unified Light/Dark AppKit Controls (Cardless)

final class FlatHoverButton: NSButton {
    enum Style {
        case ghost
        case tonal
        case primary
        case railGhost
    }

    var visualStyle: Style {
        didSet { updateAppearance() }
    }

    var isActiveState: Bool = false {
        didSet { updateAppearance() }
    }

    var activeTintColor: NSColor? {
        didSet { updateAppearance() }
    }

    var inactiveIconTintColor: NSColor? {
        didSet { updateAppearance() }
    }

    var cornerRadius: CGFloat = ClinicalTheme.controlRadius {
        didSet { layer?.cornerRadius = cornerRadius }
    }

    var labelFont: NSFont = .systemFont(ofSize: 12.5, weight: .medium) {
        didSet { updateAppearance() }
    }

    var buttonTitle: String = "" {
        didSet { updateAppearance() }
    }

    var horizontalPadding: CGFloat = 10 {
        didSet { invalidateIntrinsicContentSize() }
    }

    private var isHovering = false

    init(style: Style = .ghost, title: String = "", symbol: String? = nil, pointSize: CGFloat = 12.5, weight: NSFont.Weight = .medium, imagePosition customImagePosition: NSControl.ImagePosition? = nil, accessibilityDescription: String? = nil) {
        self.visualStyle = style
        self.buttonTitle = title
        super.init(frame: .zero)
        isBordered = false
        wantsLayer = true
        focusRingType = .none
        setButtonType(.momentaryChange)
        layer?.cornerRadius = cornerRadius
        layer?.masksToBounds = true
        if let symbol {
            image = NSImage(systemSymbolName: symbol, accessibilityDescription: accessibilityDescription ?? (title.isEmpty ? nil : title))
            symbolConfiguration = .init(pointSize: pointSize, weight: weight)
            imagePosition = customImagePosition ?? (title.isEmpty ? .imageOnly : .imageLeading)
            imageHugsTitle = true
        }
        title == "" ? (self.title = "") : (self.title = title)
        updateAppearance()
    }

    required init?(coder: NSCoder) { fatalError() }

    override var isEnabled: Bool {
        didSet {
            alphaValue = isEnabled ? 1.0 : 0.42
            updateAppearance()
        }
    }

    override var intrinsicContentSize: NSSize {
        let base = super.intrinsicContentSize
        if buttonTitle.isEmpty {
            return NSSize(width: max(26, base.width), height: max(26, base.height))
        }
        let w = base.width + horizontalPadding * 2
        return NSSize(width: ceil(w), height: max(28, ceil(base.height + 6)))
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
        updateAppearance()
    }

    override func mouseExited(with event: NSEvent) {
        isHovering = false
        updateAppearance()
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        layer?.opacity = 0.80
        super.mouseDown(with: event)
        layer?.opacity = 1.0
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateAppearance()
    }

    override func layout() {
        super.layout()
        updateAppearance()
    }

    func updateAppearance() {
        let app = effectiveAppearance
        let bgColor: NSColor
        let fgColor: NSColor

        switch visualStyle {
        case .primary:
            bgColor = isHovering ? ClinicalTheme.primaryBtnHover : ClinicalTheme.primaryBtnBg
            fgColor = ClinicalTheme.onPrimaryBtn
        case .tonal:
            if isActiveState {
                bgColor = ClinicalTheme.activePillBg
                fgColor = activeTintColor ?? ClinicalTheme.inkPrimary
            } else {
                bgColor = isHovering ? ClinicalTheme.activePillBg : ClinicalTheme.subtleBg
                fgColor = ClinicalTheme.inkPrimary
            }
        case .ghost:
            if isActiveState {
                bgColor = activeTintColor?.withAlphaComponent(0.11) ?? ClinicalTheme.activePillBg
                fgColor = activeTintColor ?? ClinicalTheme.inkPrimary
            } else {
                bgColor = isHovering ? ClinicalTheme.hoverBg : .clear
                fgColor = isHovering ? ClinicalTheme.inkPrimary : (inactiveIconTintColor ?? ClinicalTheme.inkSecondary)
            }
        case .railGhost:
            if isActiveState {
                bgColor = activeTintColor?.withAlphaComponent(0.12) ?? ClinicalTheme.railActiveBg
                fgColor = activeTintColor ?? ClinicalTheme.railActiveInk
            } else {
                bgColor = isHovering ? ClinicalTheme.railHover : .clear
                fgColor = isHovering ? ClinicalTheme.railInkPrimary : (inactiveIconTintColor ?? ClinicalTheme.railInkSecondary)
            }
        }

        layer?.backgroundColor = bgColor.resolvedCGColor(for: app)
        layer?.borderWidth = 0
        layer?.cornerRadius = cornerRadius

        let resolvedFG = fgColor.resolvedNSColor(for: app)
        contentTintColor = resolvedFG

        if !buttonTitle.isEmpty {
            let leadingSpace = (image != nil && imagePosition == .imageLeading) ? " " : ""
            let trailingSpace = (image != nil && imagePosition == .imageTrailing) ? " " : ""
            attributedTitle = NSAttributedString(
                string: leadingSpace + buttonTitle + trailingSpace,
                attributes: [
                    .font: labelFont,
                    .foregroundColor: resolvedFG
                ]
            )
        } else {
            attributedTitle = NSAttributedString(string: "")
        }
    }
}

/// Lightweight borderless inline pill tabs replacing beveled NSSegmentedControl.
final class FlatInlineTabStrip: NSView {
    var onSelect: ((Int) -> Void)?
    var selectedIndex: Int = 0 {
        didSet { refreshSelection() }
    }

    private let stack = NSStackView()
    private var buttons: [FlatHoverButton] = []

    init(labels: [String], selectedIndex: Int = 0) {
        self.selectedIndex = selectedIndex
        super.init(frame: .zero)
        stack.orientation = .horizontal
        stack.alignment = .centerY
        stack.spacing = 2
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])
        setLabels(labels)
    }

    required init?(coder: NSCoder) { fatalError() }

    func setLabels(_ labels: [String]) {
        for v in stack.arrangedSubviews {
            stack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        buttons.removeAll()
        for (idx, label) in labels.enumerated() {
            let btn = FlatHoverButton(style: .ghost, title: label)
            btn.labelFont = .systemFont(ofSize: 12, weight: idx == selectedIndex ? .medium : .regular)
            btn.horizontalPadding = 10
            btn.cornerRadius = ClinicalTheme.controlRadius
            btn.tag = idx
            btn.target = self
            btn.action = #selector(tabClicked(_:))
            btn.translatesAutoresizingMaskIntoConstraints = false
            btn.heightAnchor.constraint(equalToConstant: 26).isActive = true
            buttons.append(btn)
            stack.addArrangedSubview(btn)
        }
        refreshSelection()
    }

    private func refreshSelection() {
        for (idx, btn) in buttons.enumerated() {
            let active = idx == selectedIndex
            btn.isActiveState = active
            btn.labelFont = .systemFont(ofSize: 12, weight: active ? .medium : .regular)
            btn.inactiveIconTintColor = ClinicalTheme.inkSecondary
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        for btn in buttons { btn.updateAppearance() }
    }

    @objc private func tabClicked(_ sender: NSButton) {
        selectedIndex = sender.tag
        onSelect?(sender.tag)
    }
}

/// Clean borderless rounded search box with magnifying glass icon and inline clear button.
final class FlatSearchBoxView: NSView, NSTextFieldDelegate {
    var onTextChange: ((String) -> Void)?
    var onClear: (() -> Void)?

    enum Surface {
        case rail
        case canvas
    }

    private let surface: Surface
    private let icon = NSImageView()
    private let textField = NSTextField()
    private let shortcutBadge = NSView()
    private let shortcutLabel = NSTextField(labelWithString: "")
    private let clearButton = FlatHoverButton(style: .ghost, symbol: "xmark.circle.fill", pointSize: 11.5, weight: .medium, accessibilityDescription: "清空搜索")
    private var placeholderText: String
    private let shortcutHint: String?
    private var isFocused = false

    var stringValue: String {
        get { textField.stringValue }
        set {
            textField.stringValue = newValue
            updateTrailingVisibility()
        }
    }

    init(placeholder: String, shortcutHint: String? = nil, surface: Surface = .rail) {
        self.placeholderText = placeholder
        self.shortcutHint = shortcutHint
        self.surface = surface
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = ClinicalTheme.controlRadius
        layer?.masksToBounds = true

        icon.image = NSImage(systemSymbolName: "magnifyingglass", accessibilityDescription: nil)
        icon.symbolConfiguration = .init(pointSize: 11.5, weight: .medium)
        icon.imageScaling = .scaleProportionallyDown

        textField.isBezeled = false
        textField.isBordered = false
        textField.drawsBackground = false
        textField.focusRingType = .none
        textField.font = .systemFont(ofSize: 12.5)
        textField.lineBreakMode = .byTruncatingTail
        textField.cell?.usesSingleLineMode = true
        textField.cell?.isScrollable = true
        textField.delegate = self

        shortcutBadge.wantsLayer = true
        shortcutBadge.layer?.cornerRadius = 4
        shortcutLabel.stringValue = shortcutHint ?? ""
        shortcutLabel.font = .monospacedSystemFont(ofSize: 10.5, weight: .medium)
        shortcutLabel.translatesAutoresizingMaskIntoConstraints = false
        shortcutBadge.addSubview(shortcutLabel)

        clearButton.visualStyle = surface == .rail ? .railGhost : .ghost
        clearButton.cornerRadius = 10
        clearButton.isHidden = true
        clearButton.target = self
        clearButton.action = #selector(clearClicked)

        for v in [icon, textField, shortcutBadge, clearButton] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }

        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: 30),

            icon.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 9),
            icon.centerYAnchor.constraint(equalTo: centerYAnchor),
            icon.widthAnchor.constraint(equalToConstant: 14),
            icon.heightAnchor.constraint(equalToConstant: 14),

            textField.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 6),
            textField.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -34),
            textField.centerYAnchor.constraint(equalTo: centerYAnchor),

            shortcutLabel.leadingAnchor.constraint(equalTo: shortcutBadge.leadingAnchor, constant: 5),
            shortcutLabel.trailingAnchor.constraint(equalTo: shortcutBadge.trailingAnchor, constant: -5),
            shortcutLabel.topAnchor.constraint(equalTo: shortcutBadge.topAnchor, constant: 1.5),
            shortcutLabel.bottomAnchor.constraint(equalTo: shortcutBadge.bottomAnchor, constant: -1.5),

            shortcutBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            shortcutBadge.centerYAnchor.constraint(equalTo: centerYAnchor),

            clearButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -5),
            clearButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            clearButton.widthAnchor.constraint(equalToConstant: 20),
            clearButton.heightAnchor.constraint(equalToConstant: 20)
        ])

        updateTrailingVisibility()
        applyColors()
    }

    func setPlaceholder(_ text: String) {
        placeholderText = text
        applyColors()
    }

    private func updateTrailingVisibility() {
        let empty = textField.stringValue.isEmpty
        clearButton.isHidden = empty
        shortcutBadge.isHidden = !empty || (shortcutHint == nil || shortcutHint!.isEmpty)
    }

    required init?(coder: NSCoder) { fatalError() }

    func focus() {
        window?.makeFirstResponder(textField)
        isFocused = true
        applyColors()
    }

    func controlTextDidBeginEditing(_ obj: Notification) {
        isFocused = true
        applyColors()
    }

    func controlTextDidEndEditing(_ obj: Notification) {
        isFocused = false
        applyColors()
    }

    func controlTextDidChange(_ obj: Notification) {
        let val = textField.stringValue
        updateTrailingVisibility()
        onTextChange?(val)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            if !textField.stringValue.isEmpty {
                clearClicked()
                return true
            }
        }
        return false
    }

    @objc private func clearClicked() {
        textField.stringValue = ""
        updateTrailingVisibility()
        onTextChange?("")
        onClear?()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyColors()
    }

    override func layout() {
        super.layout()
        applyColors()
    }

    private func applyColors() {
        let app = effectiveAppearance
        let bg = surface == .rail ? ClinicalTheme.railControlBg : ClinicalTheme.subtleBg
        let fg = surface == .rail ? ClinicalTheme.railInkPrimary : ClinicalTheme.inkPrimary
        let muted = surface == .rail ? ClinicalTheme.railInkMuted : ClinicalTheme.inkTertiary

        layer?.backgroundColor = bg.resolvedCGColor(for: app)
        if isFocused {
            layer?.borderWidth = 1.0
            layer?.borderColor = ClinicalTheme.strongBorder.resolvedCGColor(for: app)
        } else {
            layer?.borderWidth = 0
            layer?.borderColor = NSColor.clear.cgColor
        }

        let resolvedMuted = muted.resolvedNSColor(for: app)
        icon.contentTintColor = resolvedMuted
        textField.textColor = fg.resolvedNSColor(for: app)
        shortcutBadge.layer?.backgroundColor = (surface == .rail ? ClinicalTheme.railActiveBg : ClinicalTheme.activePillBg).resolvedCGColor(for: app)
        shortcutLabel.textColor = resolvedMuted
        textField.placeholderAttributedString = NSAttributedString(
            string: placeholderText,
            attributes: [
                .foregroundColor: resolvedMuted,
                .font: NSFont.systemFont(ofSize: 12.5)
            ]
        )
        clearButton.inactiveIconTintColor = muted
    }
}

// MARK: - Unified SwiftUI Primitives (Cardless)

struct ClinicalHairline: View {
    var axis: Axis = .horizontal
    var color: Color = ClinicalTheme.hairlineColor

    var body: some View {
        Rectangle()
            .fill(color)
            .frame(
                width: axis == .vertical ? 0.5 : nil,
                height: axis == .horizontal ? 0.5 : nil
            )
    }
}

/// Soft borderless inset panel used for charts, history lists, and previews.
struct DesktopSectionCard<Content: View>: View {
    var padding: CGFloat = 16
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                ClinicalTheme.surfaceTintColor,
                in: RoundedRectangle(cornerRadius: ClinicalTheme.cardRadius, style: .continuous)
            )
    }
}

struct KeycapBadge: View {
    let text: String
    var size: CGFloat = 24
    var active: Bool = false
    var tint: Color = ClinicalTheme.accentColor
    var symbol: String? = nil

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: ClinicalTheme.keycapRadius, style: .continuous)
                .fill(active ? tint : ClinicalTheme.subtleColor)
                .frame(width: size, height: size)

            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: max(10, size * 0.45), weight: .bold))
                    .foregroundStyle(ClinicalTheme.onAccentColor)
            } else {
                Text(text)
                    .font(.system(size: max(10.5, size * 0.48), weight: .semibold, design: .monospaced))
                    .foregroundStyle(active ? ClinicalTheme.onAccentColor : ClinicalTheme.inkSecondaryColor)
            }
        }
    }
}

/// Signature 4-segment proportional bar showing mastered, fuzzy, wrong, and unseen portions.
struct ClinicalMasteryStripView: View {
    let mastered: Int
    let fuzzy: Int
    let wrong: Int
    let total: Int
    var height: CGFloat = 5

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let safeTotal = max(CGFloat(total), 1)
            let minSeg: CGFloat = 3.5
            let mW = mastered > 0 ? max(minSeg, w * min(1, CGFloat(mastered) / safeTotal)) : 0
            let fW = fuzzy > 0 ? max(minSeg, w * min(1, CGFloat(fuzzy) / safeTotal)) : 0
            let wW = wrong > 0 ? max(minSeg, w * min(1, CGFloat(wrong) / safeTotal)) : 0

            HStack(spacing: 0) {
                if mW > 0 { Rectangle().fill(ClinicalTheme.correctColor).frame(width: min(mW, w)) }
                if fW > 0 { Rectangle().fill(ClinicalTheme.fuzzyColor).frame(width: min(fW, w)) }
                if wW > 0 { Rectangle().fill(ClinicalTheme.wrongColor).frame(width: min(wW, w)) }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(ClinicalTheme.trackColor)
            .clipShape(RoundedRectangle(cornerRadius: height / 2, style: .continuous))
        }
        .frame(height: height)
        .accessibilityLabel("掌握 \(mastered)，模糊 \(fuzzy)，错题 \(wrong)，共 \(total) 题")
    }
}

/// AppKit counterpart of `ClinicalMasteryStripView` for zero-lag NSTableView rendering.
final class ClinicalMasteryStripNSView: NSView {
    var mastered: Int = 0 { didSet { needsDisplay = true } }
    var fuzzy: Int = 0 { didSet { needsDisplay = true } }
    var wrong: Int = 0 { didSet { needsDisplay = true } }
    var total: Int = 0 { didSet { needsDisplay = true } }
    var barHeight: CGFloat = 5 { didSet { needsDisplay = true } }

    override func draw(_ dirtyRect: NSRect) {
        let trackRect = NSRect(
            x: 0,
            y: round((bounds.height - barHeight) / 2),
            width: bounds.width,
            height: barHeight
        )
        guard trackRect.width > 0 else { return }
        let radius = barHeight / 2
        let path = NSBezierPath(roundedRect: trackRect, xRadius: radius, yRadius: radius)
        NSGraphicsContext.saveGraphicsState()
        path.addClip()
        ClinicalTheme.track.setFill()
        trackRect.fill()

        let safeTotal = CGFloat(max(total, 1))
        var cursorX = trackRect.minX
        for (value, color) in [
            (mastered, ClinicalTheme.correct),
            (fuzzy, ClinicalTheme.fuzzy),
            (wrong, ClinicalTheme.wrong)
        ] {
            guard value > 0, cursorX < trackRect.maxX else { continue }
            let rawW = trackRect.width * min(1, CGFloat(value) / safeTotal)
            let segW = min(trackRect.maxX - cursorX, max(3.5, rawW))
            color.setFill()
            NSRect(x: cursorX, y: trackRect.minY, width: segW, height: trackRect.height).fill()
            cursorX += segW
        }
        NSGraphicsContext.restoreGraphicsState()
    }
}

struct ClinicalButtonStyle: ButtonStyle {
    enum Variant {
        case primary
        case secondary
        case ghost
        case destructive
    }

    var variant: Variant = .secondary
    var compact: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        ClinicalButtonBody(configuration: configuration, variant: variant, compact: compact)
    }

    private struct ClinicalButtonBody: View {
        let configuration: Configuration
        let variant: Variant
        let compact: Bool
        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovering = false

        var body: some View {
            configuration.label
                .font(.system(size: compact ? 12 : 13, weight: variant == .primary ? .semibold : .medium))
                .padding(.horizontal, compact ? 10 : 14)
                .padding(.vertical, compact ? 5.5 : 7)
                .foregroundStyle(foreground)
                .background(background, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                .opacity(isEnabled ? (configuration.isPressed ? 0.82 : 1.0) : (variant == .primary ? 1.0 : 0.45))
                .onHover { isHovering = $0 }
                .animation(.easeOut(duration: 0.12), value: isHovering)
        }

        private var foreground: Color {
            if !isEnabled && variant == .primary { return ClinicalTheme.inkTertiaryColor }
            switch variant {
            case .primary: return ClinicalTheme.onPrimaryBtnColor
            case .secondary: return ClinicalTheme.inkPrimaryColor
            case .ghost: return isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor
            case .destructive: return ClinicalTheme.wrongColor
            }
        }

        private var background: Color {
            if !isEnabled && variant == .primary { return ClinicalTheme.subtleColor }
            switch variant {
            case .primary:
                return isHovering ? ClinicalTheme.primaryBtnHoverColor : ClinicalTheme.primaryBtnColor
            case .secondary:
                return isHovering ? ClinicalTheme.activePillColor : ClinicalTheme.subtleColor
            case .ghost:
                return isHovering ? ClinicalTheme.hoverColor : .clear
            case .destructive:
                return isHovering ? ClinicalTheme.wrongColor.opacity(0.13) : ClinicalTheme.wrongColor.opacity(0.06)
            }
        }
    }
}

struct ClinicalChip: View {
    let title: String
    let active: Bool
    var tint: Color? = nil
    let action: () -> Void

    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: active ? .medium : .regular).monospacedDigit())
                .lineLimit(1)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .foregroundStyle(foreground)
                .background(background, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
        .animation(.easeOut(duration: 0.10), value: isHovering)
    }

    private var foreground: Color {
        if active { return tint ?? ClinicalTheme.inkPrimaryColor }
        return isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor
    }

    private var background: Color {
        if active { return tint?.opacity(0.12) ?? ClinicalTheme.activePillColor }
        return isHovering ? ClinicalTheme.hoverColor : .clear
    }
}

struct StudyPanelModifier: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(minWidth: 520, idealWidth: 640, minHeight: 400, idealHeight: 520)
            .background(ClinicalTheme.canvasColor)
    }
}

extension View {
    func studyPanel() -> some View {
        modifier(StudyPanelModifier())
    }
}

struct ClinicalRootView<Content: View>: View {
    let model: AppModel
    var surfaceBackground: Color = ClinicalTheme.canvasColor
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .environment(model)
            .environment(\.macQuestionTypography, model.questionTypography)
            .tint(ClinicalTheme.accentColor)
            .background(surfaceBackground)
    }
}

/// Flat neutral pill selector matching `FlatInlineTabStrip` for Settings & compact SwiftUI panels.
struct FlatInlinePicker<T: Hashable>: View {
    let options: [(value: T, label: String)]
    @Binding var selection: T

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                FlatInlinePickerSegment(
                    label: option.label,
                    selected: selection == option.value
                ) {
                    selection = option.value
                }
            }
        }
        .padding(2)
        .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius + 1, style: .continuous))
    }
}

private struct FlatInlinePickerSegment: View {
    let label: String
    let selected: Bool
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 12, weight: selected ? .medium : .regular))
                .foregroundStyle(selected ? ClinicalTheme.inkPrimaryColor : (isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor))
                .padding(.horizontal, 9)
                .frame(maxWidth: .infinity, minHeight: 24)
                .background(
                    selected ? ClinicalTheme.paperColor : (isHovering ? ClinicalTheme.hoverColor : .clear),
                    in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius - 1, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .onHover { isHovering = $0 }
        .animation(.easeOut(duration: 0.10), value: isHovering)
    }
}

/// Crisp high-contrast flat checkbox toggle matching monochrome Codex/Claude controls.
struct FlatCheckboxToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button {
            configuration.isOn.toggle()
        } label: {
            HStack(spacing: 8) {
                ZStack {
                    RoundedRectangle(cornerRadius: 4.5, style: .continuous)
                        .fill(configuration.isOn ? ClinicalTheme.primaryBtnColor : ClinicalTheme.paperColor)
                        .frame(width: 15, height: 15)
                    RoundedRectangle(cornerRadius: 4.5, style: .continuous)
                        .stroke(configuration.isOn ? ClinicalTheme.primaryBtnColor : ClinicalTheme.strongBorderColor, lineWidth: 1.0)
                        .frame(width: 15, height: 15)
                    if configuration.isOn {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(ClinicalTheme.onPrimaryBtnColor)
                    }
                }
                configuration.label
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Native AppKit dropdown button wrapped for SwiftUI so chevrons always render trailing.
struct FlatDropdownMenuButton: NSViewRepresentable {
    let title: String
    let items: [(title: String, selected: Bool, action: () -> Void)]
    var railStyle: Bool = false
    var fontSize: CGFloat = 12
    var fullWidth: Bool = false

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> FlatHoverButton {
        let btn = FlatHoverButton(
            style: railStyle ? .railGhost : .tonal,
            title: title,
            symbol: "chevron.down",
            pointSize: 8.5,
            weight: .semibold,
            imagePosition: .imageTrailing
        )
        btn.labelFont = .systemFont(ofSize: fontSize, weight: .medium)
        btn.horizontalPadding = 8
        btn.cornerRadius = ClinicalTheme.controlRadius
        btn.target = context.coordinator
        btn.action = #selector(Coordinator.openMenu(_:))
        btn.translatesAutoresizingMaskIntoConstraints = false
        btn.heightAnchor.constraint(equalToConstant: 26).isActive = true
        return btn
    }

    func updateNSView(_ btn: FlatHoverButton, context: Context) {
        btn.visualStyle = railStyle ? .railGhost : .tonal
        btn.buttonTitle = title
        btn.labelFont = .systemFont(ofSize: fontSize, weight: .medium)
        btn.invalidateIntrinsicContentSize()
        context.coordinator.items = items
        context.coordinator.button = btn
    }

    final class Coordinator: NSObject {
        var items: [(title: String, selected: Bool, action: () -> Void)] = []
        weak var button: NSButton?

        @objc func openMenu(_ sender: NSButton) {
            let menu = NSMenu()
            for (idx, item) in items.enumerated() {
                let mi = NSMenuItem(title: item.title, action: #selector(pickItem(_:)), keyEquivalent: "")
                mi.target = self
                mi.tag = idx
                mi.state = item.selected ? .on : .off
                menu.addItem(mi)
            }
            menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
        }

        @objc func pickItem(_ sender: NSMenuItem) {
            guard items.indices.contains(sender.tag) else { return }
            items[sender.tag].action()
        }
    }
}

struct ClinicalFlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x + size.width > maxWidth && x > 0 {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            rowHeight = max(rowHeight, size.height)
            x += size.width + spacing
        }
        return CGSize(width: min(maxWidth, x == 0 ? 0 : maxWidth), height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX && x > bounds.minX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            rowHeight = max(rowHeight, size.height)
            x += size.width + spacing
        }
    }
}
