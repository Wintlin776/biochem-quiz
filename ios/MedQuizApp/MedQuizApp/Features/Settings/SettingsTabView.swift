import MedQuizCore
import SwiftUI

struct SettingsTabView: View {
    @Environment(AppModel.self) private var appModel

    @State private var passphraseInput = ""
    @State private var showPassphrase = false
    @State private var showApplySheet = false
    @State private var showDisconnectConfirm = false

    private var isBusySyncing: Bool {
        switch appModel.cloudSyncState {
        case .verifying, .syncing: true
        default: false
        }
    }

    var body: some View {
        @Bindable var model = appModel

        NavigationStack {
            Form {
                passphrasePortalSection

                Section("刷题偏好") {
                    Toggle(
                        "答对后自动下一题",
                        isOn: Binding(
                            get: { appModel.preferences.autoNext },
                            set: { val in appModel.updatePreferences { $0.autoNext = val } }
                        )
                    )

                    if appModel.preferences.autoNext {
                        Picker(
                            "跳题延迟",
                            selection: Binding(
                                get: { appModel.preferences.autoNextDelayMs },
                                set: { val in appModel.updatePreferences { $0.autoNextDelayMs = val } }
                            )
                        ) {
                            Text("快（400 ms）").tag(400)
                            Text("标准（650 ms）").tag(650)
                            Text("慢（1000 ms）").tag(1000)
                        }
                    }

                    Picker(
                        "双语默认显示",
                        selection: Binding(
                            get: { appModel.preferences.languageMode },
                            set: { val in appModel.updatePreferences { $0.languageMode = val } }
                        )
                    ) {
                        ForEach(QuestionLanguageMode.allCases) { mode in
                            Text(mode.displayName).tag(mode)
                        }
                    }

                    Picker(
                        "字号比例",
                        selection: Binding(
                            get: { appModel.preferences.fontSizeScale },
                            set: { val in appModel.updatePreferences { $0.fontSizeScale = val } }
                        )
                    ) {
                        Text("紧凑").tag(0.92)
                        Text("标准").tag(1.0)
                        Text("偏大").tag(1.12)
                        Text("大字").tag(1.24)
                    }

                    Toggle(
                        "列表隐藏超纲题",
                        isOn: Binding(
                            get: { appModel.preferences.hideOutOfScope },
                            set: { val in appModel.updatePreferences { $0.hideOutOfScope = val } }
                        )
                    )
                }

                Section("题目字体与排版") {
                    Picker(
                        "英文字体",
                        selection: Binding(
                            get: { appModel.preferences.englishFont },
                            set: { val in appModel.updatePreferences { $0.englishFont = val } }
                        )
                    ) {
                        ForEach(EnglishFontStyle.allCases) { style in
                            Text("\(style.displayName)（\(style.subtitle)）").tag(style)
                        }
                    }

                    Picker(
                        "中文字体",
                        selection: Binding(
                            get: { appModel.preferences.chineseFont },
                            set: { val in appModel.updatePreferences { $0.chineseFont = val } }
                        )
                    ) {
                        ForEach(ChineseFontStyle.allCases) { style in
                            Text("\(style.displayName)（\(style.subtitle)）").tag(style)
                        }
                    }

                    if appModel.preferences.chineseFont != .system {
                        chineseFontAssetStatusRow(appModel.preferences.chineseFont)
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("实时预览")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        RichContentView(
                            "Which enzyme catalyzes the rate-limiting step of glycolysis?",
                            fontSize: 16,
                            script: .english
                        )
                        RichContentView(
                            "糖酵解途径中的关键限速酶是（ ）。",
                            fontSize: 15.5,
                            textColor: .secondary,
                            script: .chinese
                        )
                    }
                    .padding(.vertical, 4)
                }

                Section("间隔复习计划") {
                    Picker(
                        "复习节奏",
                        selection: Binding(
                            get: { appModel.preferences.srsPreset },
                            set: { val in appModel.updatePreferences { $0.srsPreset = val } }
                        )
                    ) {
                        Text("标准（3 / 7 / 14 / 30 天）").tag(SRSPreset.standard)
                        Text("冲刺（1 / 3 / 5 / 10 天）").tag(SRSPreset.cram)
                        Text("按考期压缩").tag(SRSPreset.examDate)
                    }

                    if appModel.preferences.srsPreset == .examDate {
                        TextField(
                            "考试日期（YYYY-MM-DD）",
                            text: Binding(
                                get: { appModel.preferences.examDate },
                                set: { val in appModel.updatePreferences { $0.examDate = val } }
                            )
                        )
                        .keyboardType(.numbersAndPunctuation)
                    }
                }

                Section("题库自动跟随（GitHub）") {
                    if let index = appModel.contentIndex {
                        LabeledContent("来源仓库", value: "\(index.source.owner)/\(index.source.repo)")
                        LabeledContent("跟踪分支", value: index.source.branch)
                        LabeledContent("当前 Commit") {
                            Text(String(index.gitCommit.prefix(10)))
                                .font(.body.monospaced())
                        }
                        LabeledContent("已追踪文件") {
                            Text("\(appModel.totalTrackedFiles)")
                                .monospacedDigit()
                        }
                        LabeledContent("内容来源", value: appModel.isUsingOverlay ? "本地覆盖层（已更新）" : "编译期内置")
                    }

                    Picker("更新通道", selection: $model.updatePreference) {
                        ForEach(UpdateChannelPreference.allCases) { option in
                            Text(option.displayName).tag(option)
                        }
                    }

                    Button {
                        Task { await appModel.checkGitHubUpdates() }
                    } label: {
                        HStack {
                            Text("立即检查增量更新")
                            Spacer()
                            if appModel.updateState == .checking {
                                ProgressView()
                            }
                        }
                    }
                    .disabled(appModel.updateState == .checking)

                    if let statusText {
                        Text(statusText)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }

                if appModel.isUsingOverlay {
                    Section {
                        Button("重置为内置题库版本", role: .destructive) {
                            Task { await appModel.resetOverlayToBundled() }
                        }
                    } footer: {
                        Text("仅清除下载的题库覆盖层缓存，不影响个人刷题进度。")
                    }
                }

                Section("开发者工具") {
                    NavigationLink("公式与排版自检（SwiftMath）") {
                        FormulaLabView()
                    }
                    LabeledContent("界面架构", value: "100% 原生 SwiftUI")
                    LabeledContent("最低系统", value: "iOS 27.0")
                }
            }
            .navigationTitle("设置")
            .sheet(isPresented: $showApplySheet) {
                PassphraseApplySheet()
            }
            .confirmationDialog(
                "断开本机云同步？",
                isPresented: $showDisconnectConfirm,
                titleVisibility: .visible
            ) {
                Button("断开同步", role: .destructive) {
                    appModel.disconnectPassphrase()
                }
                Button("取消", role: .cancel) {}
            } message: {
                Text("五科共用同一口令；断开后停止同步，本地与云端已保存的进度都会保留。")
            }
        }
    }

    @ViewBuilder
    private var passphrasePortalSection: some View {
        Section {
            if appModel.isSignedIn {
                LabeledContent("当前口令") {
                    Text(appModel.syncPassphraseHint ?? "已绑定")
                        .font(.body.monospaced())
                }

                if let courses = appModel.contentIndex?.courses, !appModel.perCourseCloudCounts.isEmpty {
                    ForEach(courses) { course in
                        if let count = appModel.perCourseCloudCounts[course.id] {
                            LabeledContent(course.shortName) {
                                Text("云端 \(count.formatted()) 条")
                                    .font(.subheadline.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }

                Button {
                    Task { await appModel.syncAllCourses(silent: false) }
                } label: {
                    HStack {
                        Text("立即同步全部五科")
                        Spacer()
                        if isBusySyncing {
                            ProgressView()
                        }
                    }
                }
                .disabled(isBusySyncing)

                if let syncMessage {
                    Text(syncMessage.text)
                        .font(.footnote)
                        .foregroundStyle(syncMessage.color)
                }

                Button("断开本机同步", role: .destructive) {
                    showDisconnectConfirm = true
                }
            } else {
                Group {
                    if showPassphrase {
                        TextField("输入统一同步口令（6～128 位）", text: $passphraseInput)
                    } else {
                        SecureField("输入统一同步口令（6～128 位）", text: $passphraseInput)
                    }
                }
                .keyboardType(.asciiCapable)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .textContentType(.none)
                .submitLabel(.go)
                .onSubmit {
                    submitPassphraseIfValid()
                }

                HStack(spacing: 12) {
                    PasteButton(payloadType: String.self) { items in
                        if let first = items.first {
                            passphraseInput = PassphraseHelpers.normalized(first)
                        }
                    }
                    .labelStyle(.titleAndIcon)

                    Spacer()

                    if !passphraseInput.isEmpty {
                        Button("清空") {
                            passphraseInput = ""
                        }
                        .buttonStyle(.borderless)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    }

                    Button(showPassphrase ? "隐藏" : "显示") {
                        showPassphrase.toggle()
                    }
                    .buttonStyle(.borderless)
                    .font(.subheadline)
                    .accessibilityLabel(showPassphrase ? "隐藏口令" : "显示口令")
                }
                .alignmentGuide(.listRowSeparatorLeading) { d in d[.leading] }

                Button {
                    submitPassphraseIfValid()
                } label: {
                    HStack {
                        Text("验证并开启同步")
                            .fontWeight(.semibold)
                        Spacer()
                        if isBusySyncing {
                            ProgressView()
                        }
                    }
                }
                .disabled(isBusySyncing || !PassphraseHelpers.isValidLength(passphraseInput))

                Button("申请新口令") {
                    showApplySheet = true
                }

                if let syncMessage {
                    Text(syncMessage.text)
                        .font(.footnote)
                        .foregroundStyle(syncMessage.color)
                }
            }
        } header: {
            Text("口令门户与云同步")
        } footer: {
            Text("与网页端共享同一口令档案，五科独立命名空间增量同步，口令仅加密保存在系统钥匙串。")
        }
    }

    @ViewBuilder
    private func chineseFontAssetStatusRow(_ style: ChineseFontStyle) -> some View {
        let state = appModel.fontDownloader.states[style] ?? .notInstalled
        switch state {
        case .ready:
            Label("已就绪（Apple 系统字体）", systemImage: "checkmark.circle.fill")
                .font(.footnote)
                .foregroundStyle(AppTheme.correctColor)
        case .notInstalled:
            HStack(spacing: 8) {
                Text("需按需下载 Apple 系统字体")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Spacer()
                Button("立即下载") {
                    appModel.fontDownloader.ensureAvailable(style)
                }
                .buttonStyle(.borderless)
                .font(.footnote.weight(.semibold))
            }
        case .downloading(let pct):
            HStack(spacing: 8) {
                ProgressView()
                    .scaleEffect(0.8)
                Text("正在下载 \(style.displayName)（\(Int(pct.rounded()))%）…")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        case .failed(let message):
            VStack(alignment: .leading, spacing: 6) {
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(AppTheme.fuzzyColor)
                Button("重试下载") {
                    appModel.fontDownloader.ensureAvailable(style)
                }
                .buttonStyle(.borderless)
                .font(.footnote.weight(.semibold))
            }
        }
    }

    private func submitPassphraseIfValid() {
        guard !isBusySyncing, PassphraseHelpers.isValidLength(passphraseInput) else { return }
        let key = passphraseInput
        Task {
            let ok = await appModel.signInAndSync(rawPassphrase: key)
            if ok {
                passphraseInput = ""
            }
        }
    }

    private var syncMessage: (text: String, color: Color)? {
        switch appModel.cloudSyncState {
        case .idle:
            return nil
        case .verifying:
            return ("正在校验五科同步权限…", .secondary)
        case .syncing:
            return ("正在同步全部五科进度…", .secondary)
        case .synced(let date, let summary):
            let formatted = date.formatted(date: .omitted, time: .shortened)
            return ("已同步（\(formatted)）· \(summary)", AppTheme.correctColor)
        case .failed(let message):
            return (message, AppTheme.wrongColor)
        }
    }

    private var statusText: String? {
        switch appModel.updateState {
        case .idle:
            return nil
        case .checking:
            return "正在比对 GitHub Trees SHA…"
        case .upToDate(let version, let channel):
            return "当前已是最新版本（\(channel) · \(version)）"
        case .updated(let count, let version, let channel):
            return "已从 \(channel) 原子更新 \(count) 个文件（\(version)）"
        case .failed(let message):
            return "检查未完成：\(message)"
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
        NavigationStack {
            Form {
                Section("申请信息") {
                    TextField("昵称或备注（1～30 字）", text: $label)
                    TextField("口令（6～128 位）", text: $passphrase)
                        .font(.body.monospaced())
                        .keyboardType(.asciiCapable)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    HStack(spacing: 16) {
                        Button("随机生成") {
                            passphrase = PassphraseHelpers.generateReadable()
                            copied = false
                        }
                        Spacer()
                        Button(copied ? "已复制" : "复制口令") {
                            UIPasteboard.general.string = passphrase
                            copied = true
                        }
                    }
                    .buttonStyle(.borderless)
                }

                Section {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            Text("提交申请")
                                .fontWeight(.semibold)
                            Spacer()
                            if submitting {
                                ProgressView()
                            }
                        }
                    }
                    .disabled(submitting || label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !PassphraseHelpers.isValidLength(passphrase))
                } footer: {
                    Text("请妥善保存所填口令，管理员批准后在「口令门户」验证即可开启五科同步。")
                }

                if let feedback {
                    Section {
                        Text(feedback.text)
                            .font(.footnote)
                            .foregroundStyle(feedback.isError ? AppTheme.wrongColor : AppTheme.correctColor)
                    }
                }
            }
            .navigationTitle("申请新口令")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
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
