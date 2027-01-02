import AppKit
import MedQuizCore
import SwiftUI

struct SettingsTabView: View {
    @Environment(AppModel.self) private var appModel

    @State private var passphraseInput = ""
    @State private var showPassphrase = false
    @State private var showApplySheet = false
    @State private var showDisconnectConfirm = false
    @State private var showResetOverlayConfirm = false
    @State private var showShortcuts = false

    private var isBusySyncing: Bool {
        switch appModel.cloudSyncState {
        case .verifying, .syncing: true
        default: false
        }
    }

    var body: some View {
        @Bindable var model = appModel

        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("设置")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)

                passphrasePortalSection
                ClinicalHairline()
                appearanceAndTypographySection
                ClinicalHairline()
                studyPreferencesSection
                ClinicalHairline()
                shortcutsSection
                ClinicalHairline()
                contentUpdatesSection(model: model)
                ClinicalHairline()
                aboutSection
            }
            .padding(.horizontal, 32)
            .padding(.top, 8)
            .padding(.bottom, 28)
            .frame(maxWidth: 740, alignment: .leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ClinicalTheme.canvasColor)
        .sheet(isPresented: $showApplySheet) {
            PassphraseApplySheet()
        }
        .alert("断开本机云同步？", isPresented: $showDisconnectConfirm) {
            Button("断开同步", role: .destructive) {
                appModel.disconnectPassphrase()
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("五科共用同一口令；断开后停止同步，本地与云端已保存的进度都会保留。")
        }
        .alert("重置为内置版本？", isPresented: $showResetOverlayConfirm) {
            Button("重置", role: .destructive) {
                Task { await appModel.resetOverlayToBundled() }
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("仅重置本地静态题库覆盖层，不影响个人学习进度、笔记与口令。")
        }
    }

    // MARK: - Passphrase & Sync

    private var passphrasePortalSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionHeader("口令门户与云同步", info: "与网页端及 iOS 共享同一口令档案，五科独立增量同步，口令加密保存于系统钥匙串。")

            if appModel.isSignedIn {
                labeledRow("当前口令") {
                    Text(appModel.syncPassphraseHint ?? "已绑定")
                        .font(.system(size: 13, design: .monospaced))
                        .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                }

                if let courses = appModel.contentIndex?.courses, !appModel.perCourseCloudCounts.isEmpty {
                    let totalCloud = appModel.perCourseCloudCounts.values.reduce(0, +)
                    let breakdown = courses.compactMap { c -> String? in
                        guard let cnt = appModel.perCourseCloudCounts[c.id] else { return nil }
                        return "\(c.shortName) \(cnt.formatted())"
                    }.joined(separator: " · ")

                    labeledRow("云端记录") {
                        Text("共 \(totalCloud.formatted()) 条")
                            .font(.system(size: 12.5).monospacedDigit())
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                            .help(breakdown)
                    }
                }

                if let syncMessage {
                    Text(syncMessage.text)
                        .font(.system(size: 12))
                        .foregroundStyle(syncMessage.color)
                }

                HStack(spacing: 8) {
                    Button {
                        Task { await appModel.syncAllCourses(silent: false) }
                    } label: {
                        HStack(spacing: 6) {
                            if isBusySyncing { ProgressView().controlSize(.mini) }
                            Text("立即同步")
                        }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary, compact: true))
                    .disabled(isBusySyncing)

                    Button("断开本机同步") {
                        showDisconnectConfirm = true
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .destructive, compact: true))

                    Spacer()
                }
                .padding(.top, 2)
            } else {
                HStack(spacing: 6) {
                    HStack(spacing: 4) {
                        Group {
                            if showPassphrase {
                                TextField("同步口令", text: $passphraseInput)
                            } else {
                                SecureField("同步口令", text: $passphraseInput)
                            }
                        }
                        .textFieldStyle(.plain)
                        .font(.system(size: 13, design: .monospaced))
                        .onSubmit { submitPassphraseIfValid() }

                        if !passphraseInput.isEmpty {
                            Button {
                                passphraseInput = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 12))
                                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                                    .frame(width: 24, height: 24)
                            }
                            .buttonStyle(.plain)
                            .help("清空")
                            .accessibilityLabel("清空")
                        }

                        Button {
                            showPassphrase.toggle()
                        } label: {
                            Image(systemName: showPassphrase ? "eye.slash" : "eye")
                                .font(.system(size: 12))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .help(showPassphrase ? "隐藏口令" : "显示口令")
                        .accessibilityLabel(showPassphrase ? "隐藏口令" : "显示口令")
                    }
                    .padding(.leading, 10)
                    .padding(.trailing, 4)
                    .frame(minHeight: 32)
                    .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))

                    Button {
                        if let s = NSPasteboard.general.string(forType: .string) {
                            passphraseInput = PassphraseHelpers.normalized(s)
                        }
                    } label: {
                        Image(systemName: "doc.on.clipboard")
                            .font(.system(size: 12.5, weight: .medium))
                            .frame(width: 30, height: 30)
                    }
                    .buttonStyle(SettingsIconButtonStyle())
                    .help("粘贴")
                    .accessibilityLabel("粘贴")
                }

                if !passphraseInput.isEmpty && !PassphraseHelpers.isValidLength(passphraseInput) {
                    Text("口令长度需为 6～128 位。")
                        .font(.system(size: 12))
                        .foregroundStyle(ClinicalTheme.wrongColor)
                } else if let syncMessage {
                    Text(syncMessage.text)
                        .font(.system(size: 12))
                        .foregroundStyle(syncMessage.color)
                }

                HStack(spacing: 8) {
                    Button {
                        submitPassphraseIfValid()
                    } label: {
                        HStack(spacing: 6) {
                            if isBusySyncing { ProgressView().controlSize(.mini) }
                            Text("验证并开启同步")
                        }
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .primary, compact: true))
                    .disabled(isBusySyncing || !PassphraseHelpers.isValidLength(passphraseInput))

                    Button("申请新口令") {
                        showApplySheet = true
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))

                    Spacer()
                }
            }
        }
    }

    // MARK: - Appearance & Classical Typography

    private var appearanceAndTypographySection: some View {
        @Bindable var model = appModel
        return VStack(alignment: .leading, spacing: 14) {
            sectionHeader("外观与题目排版", info: "使用 macOS 系统内置与按需下载字体，中英混排时英文专业术语自动沿用所选衬线体。")

            labeledRow("外观模式") {
                FlatInlinePicker(
                    options: MacAppearanceMode.allCases.map { ($0, $0.displayName) },
                    selection: $model.appearanceMode
                )
                .frame(width: 240)
            }

            labeledRow("题目字号") {
                FlatInlinePicker(
                    options: [(0.92, "紧凑"), (1.0, "标准"), (1.12, "偏大"), (1.24, "大字")],
                    selection: Binding(
                        get: { appModel.preferences.fontSizeScale },
                        set: { val in appModel.updatePreferences { $0.fontSizeScale = val } }
                    )
                )
                .frame(width: 240)
            }

            labeledRow("双语默认显示") {
                FlatInlinePicker(
                    options: QuestionLanguageMode.allCases.map { ($0, $0.displayName) },
                    selection: Binding(
                        get: { appModel.preferences.languageMode },
                        set: { val in appModel.updatePreferences { $0.languageMode = val } }
                    )
                )
                .frame(width: 240)
            }

            labeledRow("英文字体") {
                FlatDropdownMenuButton(
                    title: appModel.preferences.englishFont.displayName,
                    items: EnglishFontStyle.allCases.map { style in
                        (
                            title: "\(style.displayName) · \(style.subtitle)",
                            selected: appModel.preferences.englishFont == style,
                            action: { appModel.updatePreferences { $0.englishFont = style } }
                        )
                    },
                    fontSize: 12.5
                )
                .frame(width: 240, alignment: .trailing)
            }

            labeledRow("中文字体") {
                HStack(spacing: 8) {
                    chineseFontBadge(appModel.preferences.chineseFont)
                    FlatDropdownMenuButton(
                        title: appModel.preferences.chineseFont.displayName,
                        items: ChineseFontStyle.allCases.map { style in
                            (
                                title: style.displayName,
                                selected: appModel.preferences.chineseFont == style,
                                action: { appModel.updatePreferences { $0.chineseFont = style } }
                            )
                        },
                        fontSize: 12.5
                    )
                }
                .frame(width: 240, alignment: .trailing)
            }

            RichContentView(
                "米氏方程描述酶促反应初速度与底物浓度的定量关系：Michaelis–Menten kinetics and <i>K</i><sub>m</sub> affinity.",
                fontSize: 15 * CGFloat(appModel.preferences.fontSizeScale)
            )
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.cardRadius, style: .continuous))
        }
    }

    @ViewBuilder
    private func chineseFontBadge(_ style: ChineseFontStyle) -> some View {
        switch appModel.fontDownloader.states[style] ?? .ready {
        case .ready:
            EmptyView()
        case .notInstalled:
            Button("下载") { appModel.fontDownloader.ensureAvailable(style) }
                .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
        case .downloading(let pct):
            Text("\(Int(pct))%")
                .font(.system(size: 11).monospacedDigit())
                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
        case .failed:
            Button("重试") { appModel.fontDownloader.ensureAvailable(style) }
                .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
        }
    }

    // MARK: - Study & SRS

    private var studyPreferencesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionHeader("刷题与间隔复习偏好")

            Toggle(
                "答对后自动下一题",
                isOn: Binding(
                    get: { appModel.preferences.autoNext },
                    set: { val in appModel.updatePreferences { $0.autoNext = val } }
                )
            )
            .toggleStyle(FlatCheckboxToggleStyle())
            .font(.system(size: 13))
            .foregroundStyle(ClinicalTheme.inkPrimaryColor)

            if appModel.preferences.autoNext {
                labeledRow("自动跳题延迟") {
                    FlatInlinePicker(
                        options: [(400, "快 0.4s"), (650, "标准 0.65s"), (1000, "慢 1.0s")],
                        selection: Binding(
                            get: { appModel.preferences.autoNextDelayMs },
                            set: { val in appModel.updatePreferences { $0.autoNextDelayMs = val } }
                        )
                    )
                    .frame(width: 240)
                }
            }

            Toggle(
                "列表默认隐藏超纲题",
                isOn: Binding(
                    get: { appModel.preferences.hideOutOfScope },
                    set: { val in appModel.updatePreferences { $0.hideOutOfScope = val } }
                )
            )
            .toggleStyle(FlatCheckboxToggleStyle())
            .font(.system(size: 13))
            .foregroundStyle(ClinicalTheme.inkPrimaryColor)

            labeledRow("间隔复习节奏") {
                FlatDropdownMenuButton(
                    title: srsPresetLabel(appModel.preferences.srsPreset),
                    items: [
                        (title: "标准（3/7/14/30 天）", selected: appModel.preferences.srsPreset == .standard, action: { appModel.updatePreferences { $0.srsPreset = .standard } }),
                        (title: "冲刺（1/3/5/10 天）", selected: appModel.preferences.srsPreset == .cram, action: { appModel.updatePreferences { $0.srsPreset = .cram } }),
                        (title: "按考期压缩", selected: appModel.preferences.srsPreset == .examDate, action: { appModel.updatePreferences { $0.srsPreset = .examDate } })
                    ],
                    fontSize: 12.5
                )
                .frame(width: 240, alignment: .trailing)
            }

            if appModel.preferences.srsPreset == .examDate {
                labeledRow("考试日期") {
                    TextField(
                        "YYYY-MM-DD",
                        text: Binding(
                            get: { appModel.preferences.examDate },
                            set: { val in appModel.updatePreferences { $0.examDate = val } }
                        )
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 13, design: .monospaced))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .frame(width: 160)
                    .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))
                }
            }
        }
    }

    // MARK: - Collapsible Shortcuts

    private var shortcutsSection: some View {
        let items: [(String, String)] = [
            ("⌘1 – ⌘5", "切换工作台视图"),
            ("⌘K / ⌘F", "全局搜索"),
            ("⇧⌘R", "继续上次刷题"),
            ("⌘R", "同步五科进度"),
            ("⌃⌘S", "收起 / 展开导航栏"),
            ("⌥⌘I", "切换右侧检查器"),
            ("← / →", "刷题时切换上 / 下一题"),
            ("A–E / 1–5", "选择选项或主观自评"),
            ("↵", "提交多选 / 显示参考答案"),
            ("F / M", "收藏本题 / 标记模糊"),
            ("G / N / I", "答题卡 / 笔记 / AI 助教"),
            ("Esc", "关闭检查器或返回")
        ]
        return DisclosureGroup(isExpanded: $showShortcuts) {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 24), GridItem(.flexible(), spacing: 24)], spacing: 9) {
                ForEach(items, id: \.0) { key, desc in
                    HStack {
                        Text(desc)
                            .font(.system(size: 12.5))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        Spacer()
                        Text(key)
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2.5)
                            .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                            .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                    }
                }
            }
            .padding(.top, 10)
        } label: {
            Text("桌面快捷键速查")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
        }
        .tint(ClinicalTheme.inkSecondaryColor)
    }

    // MARK: - Content OTA

    private func contentUpdatesSection(model: AppModel) -> some View {
        @Bindable var bindModel = model
        return VStack(alignment: .leading, spacing: 12) {
            sectionHeader("题库自动跟随（GitHub）")

            if let index = appModel.contentIndex {
                labeledRow("题库版本") {
                    HStack(spacing: 6) {
                        Text(String(index.gitCommit.prefix(7)))
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        if appModel.isUsingOverlay {
                            Text("覆盖层")
                                .font(.system(size: 11, weight: .medium))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1.5)
                                .background(ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                                .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                        }
                    }
                    .help("\(index.source.owner)/\(index.source.repo) (\(index.source.branch)) · \(appModel.totalTrackedFiles) 文件")
                }
            }

            labeledRow("更新通道") {
                FlatDropdownMenuButton(
                    title: bindModel.updatePreference.displayName,
                    items: UpdateChannelPreference.allCases.map { option in
                        (
                            title: option.displayName,
                            selected: bindModel.updatePreference == option,
                            action: { bindModel.updatePreference = option }
                        )
                    },
                    fontSize: 12.5
                )
                .frame(width: 240, alignment: .trailing)
            }

            if let statusText {
                Text(statusText)
                    .font(.system(size: 12))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
            }

            HStack(spacing: 8) {
                Button {
                    Task { await appModel.checkGitHubUpdates() }
                } label: {
                    HStack(spacing: 6) {
                        if appModel.updateState == .checking { ProgressView().controlSize(.mini) }
                        Text("立即检查增量更新")
                    }
                }
                .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
                .disabled(appModel.updateState == .checking)

                if appModel.isUsingOverlay {
                    Button("重置为内置版本") {
                        showResetOverlayConfirm = true
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .destructive, compact: true))
                }
                Spacer()
            }
        }
    }

    private var aboutSection: some View {
        HStack {
            Text("MedQuiz")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
            Text(appVersionString)
                .font(.system(size: 12.5).monospacedDigit())
                .foregroundStyle(ClinicalTheme.inkTertiaryColor)
            Spacer()
            Button("排版自检") {
                appModel.onOpenFormulaLab?()
            }
            .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))
        }
    }

    private var appVersionString: String {
        let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
        return "v\(ver)"
    }

    private func sectionHeader(_ title: String, info: String? = nil) -> some View {
        HStack(spacing: 5) {
            Text(title)
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
            if let info {
                Image(systemName: "info.circle")
                    .font(.system(size: 11.5))
                    .foregroundStyle(ClinicalTheme.inkTertiaryColor)
                    .help(info)
                    .accessibilityLabel(info)
            }
        }
    }

    private func labeledRow<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(ClinicalTheme.inkPrimaryColor)
            Spacer()
            content()
        }
    }

    private func srsPresetLabel(_ preset: SRSPreset) -> String {
        switch preset {
        case .standard: "标准（3/7/14/30 天）"
        case .cram: "冲刺（1/3/5/10 天）"
        case .examDate: "按考期压缩"
        }
    }

    private func submitPassphraseIfValid() {
        guard !isBusySyncing, PassphraseHelpers.isValidLength(passphraseInput) else { return }
        let key = passphraseInput
        Task {
            let ok = await appModel.signInAndSync(rawPassphrase: key)
            if ok { passphraseInput = "" }
        }
    }

    private var syncMessage: (text: String, color: Color)? {
        switch appModel.cloudSyncState {
        case .idle: nil
        case .verifying: ("正在校验五科同步权限…", ClinicalTheme.inkSecondaryColor)
        case .syncing: ("正在同步全部五科进度…", ClinicalTheme.inkSecondaryColor)
        case .synced(let date, let summary):
            ("已同步（\(date.formatted(date: .omitted, time: .shortened))）· \(summary)", ClinicalTheme.correctColor)
        case .failed(let message): (message, ClinicalTheme.wrongColor)
        }
    }

    private var statusText: String? {
        switch appModel.updateState {
        case .idle: nil
        case .checking: "正在比对 GitHub Trees SHA…"
        case .upToDate(let version, let channel): "当前已是最新版本（\(channel) · \(version)）"
        case .updated(let count, let version, let channel): "已从 \(channel) 原子更新 \(count) 个文件（\(version)）"
        case .failed(let message): "检查未完成：\(message)"
        }
    }
}

private struct SettingsIconButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        BodyView(configuration: configuration)
    }

    private struct BodyView: View {
        let configuration: Configuration
        @State private var isHovering = false

        var body: some View {
            configuration.label
                .foregroundStyle(isHovering ? ClinicalTheme.inkPrimaryColor : ClinicalTheme.inkSecondaryColor)
                .background(isHovering ? ClinicalTheme.activePillColor : ClinicalTheme.subtleColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                .opacity(configuration.isPressed ? 0.78 : 1.0)
                .onHover { isHovering = $0 }
        }
    }
}

private struct PassphraseApplySheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var appModel

    @State private var label = ""
    @State private var passphrase = PassphraseHelpers.generateReadable()
    @State private var submitting = false
    @State private var feedback: (text: String, isError: Bool)?
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("申请新口令")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(ClinicalTheme.inkPrimaryColor)
                Spacer()
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11.5, weight: .semibold))
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(ClinicalButtonStyle(variant: .ghost, compact: true))
                .keyboardShortcut(.cancelAction)
                .help("关闭")
                .accessibilityLabel("关闭")
            }

            ClinicalHairline()

            VStack(alignment: .leading, spacing: 8) {
                Text("昵称或备注（1～30 字）")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                TextField("例如：张三 · 2027 级临床", text: $label)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("口令（6～128 位）")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ClinicalTheme.inkSecondaryColor)
                TextField("口令", text: $passphrase)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13, design: .monospaced))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(ClinicalTheme.surfaceTintColor, in: RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: ClinicalTheme.controlRadius, style: .continuous).stroke(ClinicalTheme.hairlineColor.opacity(0.8), lineWidth: 0.5))

                HStack(spacing: 8) {
                    Button("随机生成") {
                        passphrase = PassphraseHelpers.generateReadable()
                        copied = false
                    }
                    .buttonStyle(ClinicalButtonStyle(variant: .secondary, compact: true))

                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(passphrase, forType: .string)
                        copied = true
                    } label: {
                        Image(systemName: copied ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 12, weight: .medium))
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(SettingsIconButtonStyle())
                    .help(copied ? "已复制" : "复制口令")
                    .accessibilityLabel("复制口令")
                }
            }

            Text("请妥善保存所填口令，管理员批准后在「口令门户」验证即可开启五科同步。")
                .font(.system(size: 12))
                .foregroundStyle(ClinicalTheme.inkTertiaryColor)

            if let feedback {
                Text(feedback.text)
                    .font(.system(size: 12))
                    .foregroundStyle(feedback.isError ? ClinicalTheme.wrongColor : ClinicalTheme.correctColor)
            }

            Spacer()

            HStack {
                Spacer()
                Button {
                    Task { await submit() }
                } label: {
                    HStack(spacing: 6) {
                        if submitting { ProgressView().controlSize(.mini) }
                        Text("提交申请")
                    }
                }
                .buttonStyle(ClinicalButtonStyle(variant: .primary))
                .disabled(submitting || label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !PassphraseHelpers.isValidLength(passphrase))
            }
        }
        .padding(20)
        .frame(width: 460, height: 380)
        .background(ClinicalTheme.canvasColor)
    }

    private func submit() async {
        submitting = true
        defer { submitting = false }
        let res = await appModel.applyForPassphrase(label: label, passphrase: passphrase)
        switch res {
        case .submitted(let message, let keyHint):
            feedback = ("\(message)（\(keyHint)）。批准后即可在设置中验证登录。", false)
        case .failed(let message, _):
            feedback = (message, true)
        }
    }
}
