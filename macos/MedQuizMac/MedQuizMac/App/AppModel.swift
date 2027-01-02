import AppKit
import Foundation
import MedQuizCore
import Observation

enum ContentUpdateState: Equatable {
    case idle
    case checking
    case upToDate(version: String, channel: String)
    case updated(changedFiles: Int, version: String, channel: String)
    case failed(String)
}

enum CloudSyncUIState: Equatable {
    case idle
    case verifying
    case syncing
    case synced(Date, summary: String)
    case failed(String)
}

enum Destination: Equatable, Hashable {
    case home
    case review
    case analytics
    case forum
    case vocab
    case search
    case settings
    case course(CourseIndexEntry)

    var title: String {
        switch self {
        case .home: "题库总览"
        case .review: "复习中心"
        case .analytics: "学习统计"
        case .forum: "纠错讨论"
        case .vocab: "医学词库"
        case .search: "全局搜索"
        case .settings: "设置"
        case .course(let course): course.name
        }
    }

    var shortTitle: String {
        switch self {
        case .course(let course): course.shortName
        default: title
        }
    }

    var symbol: String {
        switch self {
        case .home: "square.grid.2x2"
        case .review: "clock.arrow.circlepath"
        case .analytics: "chart.bar"
        case .forum: "bubble.left.and.text.bubble.right"
        case .vocab: "character.book.closed"
        case .search: "magnifyingglass"
        case .settings: "gearshape"
        case .course: "circle.fill"
        }
    }
}

struct ResumeBarTarget: Equatable {
    let course: CourseIndexEntry
    let chapter: Int
    let chapterTitle: String
    let questionID: String?
    let isContextual: Bool
    let hasHistory: Bool
}

struct GlobalResumeLaunchPayload: Identifiable {
    let id = UUID()
    let course: CourseIndexEntry
    let title: String
    let questions: [Question]
    let initialQuestionID: String?
    let records: [String: StudyRecord]
}

struct ExamLaunchConfig {
    let course: CourseIndexEntry
    let chapters: [ChapterInfo]
    let questions: [Question]
    let scopeLabel: String
    let selectedTypes: [String]
    let blueprint: ExamBlueprint
    let initialRecords: [String: StudyRecord]
    let onFinished: () -> Void
}

enum RightInspectorTab: String, CaseIterable, Identifiable {
    case answerSheet
    case filter
    case note
    case feedback
    case tutor
    case report

    var id: String { rawValue }

    var title: String {
        switch self {
        case .answerSheet: "答题卡"
        case .filter: "筛选与排版"
        case .note: "笔记与标签"
        case .feedback: "纠错讨论"
        case .tutor: "AI 助教"
        case .report: "成绩单"
        }
    }

    var shortTitle: String {
        switch self {
        case .answerSheet: "答题卡"
        case .filter: "筛选"
        case .note: "笔记"
        case .feedback: "纠错"
        case .tutor: "AI"
        case .report: "成绩单"
        }
    }

    var symbol: String {
        switch self {
        case .answerSheet: "square.grid.3x3"
        case .filter: "slider.horizontal.3"
        case .note: "note.text"
        case .feedback: "bubble.left"
        case .tutor: "sparkles"
        case .report: "chart.bar.doc.horizontal"
        }
    }
}

@MainActor
enum RightInspectorContent {
    case quiz(QuizSessionViewModel, RightInspectorTab)
    case exam(ExamSessionViewModel, RightInspectorTab)
    case examReport(course: CourseIndexEntry, report: ExamReport, scopeLabel: String, onRetakeMissed: (() -> Void)?)
    case feedback(course: CourseIndexEntry, question: Question, onPracticeQuestion: (() -> Void)?)
    case vocab(entry: VocabEntry, subjectName: String)

    var title: String {
        switch self {
        case .quiz(_, let tab): tab.title
        case .exam(_, let tab): tab.title
        case .examReport: "成绩单"
        case .feedback: "纠错讨论"
        case .vocab: "词条详情"
        }
    }
}

@Observable
@MainActor
final class AppModel {
    let repository: ContentRepository
    let updater: GitHubContentUpdater
    let database: StudyDatabase?
    #if os(macOS) && DEBUG && LOCAL_UI_CHECK
    let passphraseStore = KeychainPassphraseStore(service: "com.wintlin.medquiz.mac.localcheck")
    #else
    let passphraseStore = KeychainPassphraseStore()
    #endif
    let cloudSync: CloudSyncService
    let aiTutor: AITutorService
    let corrections: CorrectionsService
    let fontDownloader = MacFontDownloader()

    var contentIndex: ContentIndex?
    var vocabManifest: VocabManifest?
    var loadError: String?
    var isUsingOverlay = false
    var updateState: ContentUpdateState = .idle
    var updatePreference: UpdateChannelPreference = .mirrorFirst
    var lastCheckedAt: Date?

    var preferences = StudyPreferences()
    var appearanceMode: MacAppearanceMode = {
        let raw = UserDefaults.standard.string(forKey: "medquiz_mac_appearance_v1") ?? ""
        return MacAppearanceMode(rawValue: raw) ?? .system
    }() {
        didSet {
            UserDefaults.standard.set(appearanceMode.rawValue, forKey: "medquiz_mac_appearance_v1")
            appearanceMode.apply()
        }
    }

    var courseSummaries: [CourseID: CourseSavedSummary] = [:]
    var isIndexingSearch = false
    var searchReady = false
    var preferredReviewFilter: QuestionStatusFilter = .due
    var globalSearchQuery: String = ""
    var globalSearchScope: CourseID? = nil

    // Unified router callbacks owned by StudyWindow
    @ObservationIgnored var onOpenQuiz: ((GlobalResumeLaunchPayload, Bool) -> Void)?
    @ObservationIgnored var onOpenExamSetup: ((CourseIndexEntry, CourseManifest, [Question], [String: StudyRecord], [ExamHistoryEntry]) -> Void)?
    @ObservationIgnored var onOpenExam: ((ExamLaunchConfig) -> Void)?
    @ObservationIgnored var onOpenInspector: ((RightInspectorContent) -> Void)?
    @ObservationIgnored var onCloseInspector: (() -> Void)?
    @ObservationIgnored var onOpenFormulaLab: (() -> Void)?
    @ObservationIgnored var onRequestSettings: (() -> Void)?
    @ObservationIgnored var onNavigate: ((Destination) -> Void)?

    var focusedCourseStack: [CourseID] = []
    var focusedCourseID: CourseID? { focusedCourseStack.last }
    var lastSessionsByCourse: [CourseID: CourseLastSession] = [:]
    var chapterTitlesByCourse: [CourseID: [Int: String]] = [:]
    var firstChapterByCourse: [CourseID: Int] = [:]

    // Passphrase Portal & D1 Cloud Sync state
    var isSignedIn = false
    var syncPassphraseHint: String?
    var cloudSyncState: CloudSyncUIState = .idle
    var perCourseCloudCounts: [CourseID: Int] = [:]
    var lastSyncedAt: Date?
    var homeSyncBanner: (text: String, isError: Bool)?
    var preferredAIModel: AIModelOption = {
        let raw = UserDefaults.standard.string(forKey: "medquiz_ai_model_v1") ?? ""
        return AIModelOption(rawValue: raw) ?? .geminiHelium
    }() {
        didSet {
            UserDefaults.standard.set(preferredAIModel.rawValue, forKey: "medquiz_ai_model_v1")
        }
    }

    var currentPassphrase: String? { activePassphrase }

    var questionTypography: MacQuestionTypography {
        MacQuestionTypography(
            englishFont: preferences.englishFont,
            chineseFont: preferences.chineseFont,
            catalogVersion: fontDownloader.catalogVersion
        )
    }

    private var activePassphrase: String?
    private var autoSyncTask: Task<Void, Never>?
    private var homeBannerDismissTask: Task<Void, Never>?

    var totalQuestions: Int {
        contentIndex?.courses.reduce(0) { $0 + $1.totalQuestions } ?? 0
    }

    var totalChapters: Int {
        contentIndex?.courses.reduce(0) { $0 + $1.chapterCount } ?? 0
    }

    var totalTrackedFiles: Int {
        contentIndex?.files.count ?? 0
    }

    var totalDone: Int {
        courseSummaries.values.reduce(0) { $0 + $1.done }
    }

    var totalDue: Int {
        courseSummaries.values.reduce(0) { $0 + $1.due }
    }

    var totalWrong: Int {
        courseSummaries.values.reduce(0) { $0 + $1.wrong }
    }

    var totalFuzzy: Int {
        courseSummaries.values.reduce(0) { $0 + $1.fuzzy }
    }

    var totalBookmarked: Int {
        courseSummaries.values.reduce(0) { $0 + $1.bookmarked }
    }

    init() {
        let bundleURL = Bundle.main.url(forResource: "ContentBundle", withExtension: nil)
            ?? Bundle.main.bundleURL.appendingPathComponent("ContentBundle", isDirectory: true)
        let overlayURL = ContentRepository.defaultOverlayRootURL()
        let repo = ContentRepository(bundleRootURL: bundleURL, overlayRootURL: overlayURL)
        self.repository = repo
        self.updater = GitHubContentUpdater(repository: repo, overlayRootURL: overlayURL)
        self.database = try? StudyDatabase()

        let baseURL = (try? repo.loadContentIndex().source.pagesMirrorBaseURL) ?? "https://biochem-quiz-alo.pages.dev"
        self.cloudSync = CloudSyncService(baseURL: baseURL)
        self.aiTutor = AITutorService(baseURL: baseURL)
        self.corrections = CorrectionsService(baseURL: baseURL)
    }

    func loadInitialContent() {
        do {
            let loadedIndex = try repository.loadContentIndex()
            contentIndex = loadedIndex
            vocabManifest = try repository.loadVocabManifest()
            isUsingOverlay = repository.isUsingOverlay()
            var titlesByCourse: [CourseID: [Int: String]] = [:]
            var firstByCourse: [CourseID: Int] = [:]
            for c in loadedIndex.courses {
                if let manifest = try? repository.loadCourseManifest(courseID: c.id) {
                    titlesByCourse[c.id] = Dictionary(uniqueKeysWithValues: manifest.chapters.map { ($0.chapter, $0.title) })
                    if let first = manifest.chapters.first?.chapter {
                        firstByCourse[c.id] = first
                    }
                }
            }
            chapterTitlesByCourse = titlesByCourse
            firstChapterByCourse = firstByCourse
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }

        if let savedKey = passphraseStore.load(), PassphraseHelpers.isValidLength(savedKey) {
            activePassphrase = savedKey
            syncPassphraseHint = PassphraseHelpers.mask(savedKey)
            isSignedIn = true
        } else {
            activePassphrase = nil
            syncPassphraseHint = nil
            isSignedIn = false
        }

        Task {
            await loadUserState()
            if isSignedIn {
                await syncAllCourses(silent: true)
            }
            await rebuildSearchIndexIfNeeded()
        }
    }

    func loadUserState() async {
        guard let database else { return }
        if let loadedPrefs = try? await database.loadGlobalPrefs() {
            preferences = loadedPrefs
            if loadedPrefs.chineseFont != .system && !MacQuestionTypography.isInstalled(loadedPrefs.chineseFont) {
                fontDownloader.ensureAvailable(loadedPrefs.chineseFont)
            }
        }
        await refreshSummaries()
    }

    func refreshSummaries() async {
        guard let database else { return }
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        if let summaries = try? await database.loadAllCourseSummaries(nowMs: nowMs) {
            courseSummaries = summaries
        }
        if let sessions = try? await database.loadAllLastSessions() {
            lastSessionsByCourse = sessions
        }
    }

    // MARK: - Resume Target

    var activeResumeTarget: ResumeBarTarget? {
        guard let courses = contentIndex?.courses, !courses.isEmpty else { return nil }
        let targetCourse: CourseIndexEntry
        let isContextual: Bool
        if let focusedID = focusedCourseID,
           let focusedCourse = courseEntry(for: focusedID) {
            targetCourse = focusedCourse
            isContextual = true
        } else if let latest = lastSessionsByCourse.max(by: { $0.value.updatedAt < $1.value.updatedAt }),
                  let latestCourse = courseEntry(for: latest.key) {
            targetCourse = latestCourse
            isContextual = false
        } else {
            targetCourse = courses[0]
            isContextual = false
        }

        let session = lastSessionsByCourse[targetCourse.id]
        let chapter = session?.chapter ?? firstChapterByCourse[targetCourse.id] ?? 1
        let chapterTitle = chapterTitlesByCourse[targetCourse.id]?[chapter] ?? "第 \(chapter) 章"
        return ResumeBarTarget(
            course: targetCourse,
            chapter: chapter,
            chapterTitle: chapterTitle,
            questionID: session?.questionId,
            isContextual: isContextual,
            hasHistory: session != nil
        )
    }

    func updateLastSessionCache(course: CourseID, session: CourseLastSession) {
        lastSessionsByCourse[course] = session
    }

    func pushFocusedCourse(_ courseID: CourseID) {
        focusedCourseStack.append(courseID)
    }

    func popFocusedCourse(_ courseID: CourseID) {
        if let idx = focusedCourseStack.lastIndex(of: courseID) {
            focusedCourseStack.remove(at: idx)
        }
    }

    func openActiveResumeSession() {
        guard let target = activeResumeTarget else { return }
        let repo = repository
        let db = database
        Task {
            let allQs = (try? repo.loadAllQuestions(courseID: target.course.id)) ?? []
            let chQs = allQs.filter { $0.chapter == target.chapter }
            let finalQs = chQs.isEmpty ? allQs : chQs
            guard !finalQs.isEmpty else { return }
            let records = (try? await db?.loadRecords(course: target.course.id)) ?? [:]
            let startID: String?
            if let qid = target.questionID, finalQs.contains(where: { $0.id == qid }) {
                startID = qid
            } else {
                startID = finalQs.first?.id
            }
            onOpenQuiz?(GlobalResumeLaunchPayload(
                course: target.course,
                title: target.chapterTitle,
                questions: finalQs,
                initialQuestionID: startID,
                records: records
            ), true)
        }
    }

    func updatePreferences(_ mutate: (inout StudyPreferences) -> Void) {
        var next = preferences
        mutate(&next)
        preferences = next
        if next.chineseFont != .system && !MacQuestionTypography.isInstalled(next.chineseFont) {
            fontDownloader.ensureAvailable(next.chineseFont)
        }
        guard let database else { return }
        Task {
            try? await database.saveGlobalPrefs(next)
        }
    }

    private func filterMemoryKey(for courseID: CourseID) -> String {
        "medquiz_course_filter_v1_\(courseID.rawValue)"
    }

    func filterMemory(for courseID: CourseID) -> CourseFilterMemory {
        guard let data = UserDefaults.standard.data(forKey: filterMemoryKey(for: courseID)),
              let decoded = try? JSONDecoder().decode(CourseFilterMemory.self, from: data) else {
            return CourseFilterMemory()
        }
        return decoded
    }

    func saveFilterMemory(_ memory: CourseFilterMemory, for courseID: CourseID) {
        if let data = try? JSONEncoder().encode(memory) {
            UserDefaults.standard.set(data, forKey: filterMemoryKey(for: courseID))
        }
    }

    func rebuildSearchIndexIfNeeded() async {
        guard let database, !isIndexingSearch else { return }
        isIndexingSearch = true
        defer { isIndexingSearch = false }
        let repo = repository
        do {
            try await database.ensureSearchIndex(repository: repo)
            searchReady = true
        } catch {
            searchReady = false
        }
    }

    // MARK: - Passphrase Portal & D1 Cloud Sync

    func signInAndSync(rawPassphrase: String) async -> Bool {
        let key = PassphraseHelpers.normalized(rawPassphrase)
        guard let courses = contentIndex?.courses, !courses.isEmpty else {
            cloudSyncState = .failed("未加载到学科配置")
            return false
        }
        cloudSyncState = .verifying
        let result = await cloudSync.verifyPassphrase(key, courses: courses)
        switch result {
        case .verified(let summaries):
            do {
                try passphraseStore.save(key)
            } catch {
                cloudSyncState = .failed(error.localizedDescription)
                return false
            }
            activePassphrase = key
            syncPassphraseHint = PassphraseHelpers.mask(key)
            isSignedIn = true
            var counts: [CourseID: Int] = [:]
            for s in summaries {
                counts[s.course] = s.recordCount
            }
            perCourseCloudCounts = counts
            if let database {
                try? await database.resetSyncCursors()
            }
            await syncAllCourses(silent: false)
            return true
        case .failed(let message, _):
            cloudSyncState = .failed(message)
            return false
        }
    }

    func applyForPassphrase(label: String, passphrase: String) async -> PassphraseApplyResult {
        await cloudSync.applyPassphrase(label: label, passphrase: passphrase)
    }

    func syncAllCourses(silent: Bool = false) async {
        guard isSignedIn, let key = activePassphrase,
              let courses = contentIndex?.courses,
              let database else { return }
        if !silent {
            cloudSyncState = .syncing
        } else if case .syncing = cloudSyncState {
            return
        } else {
            cloudSyncState = .syncing
        }

        let report = await cloudSync.syncAllCourses(courses, passphrase: key, database: database)
        await refreshSummaries()

        var counts = perCourseCloudCounts
        for item in report.results {
            if case .synced(let course, _, let recordCount, _, _) = item {
                counts[course] = recordCount
            }
        }
        perCourseCloudCounts = counts
        lastSyncedAt = report.completedAt

        if let firstFailure = report.failures.first {
            cloudSyncState = .failed("\(firstFailure.1)")
        } else {
            let summary = "拉取 \(report.totalPulled) · 推送 \(report.totalPushed)"
            cloudSyncState = .synced(report.completedAt, summary: summary)
        }
    }

    func scheduleDebouncedSync(for courseID: CourseID) {
        guard isSignedIn, activePassphrase != nil else { return }
        autoSyncTask?.cancel()
        autoSyncTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(2500))
            guard !Task.isCancelled else { return }
            await syncCourseIfSignedIn(courseID)
        }
    }

    func syncCourseIfSignedIn(_ courseID: CourseID) async {
        guard isSignedIn, let key = activePassphrase,
              let course = courseEntry(for: courseID),
              let database else { return }
        let res = await cloudSync.syncCourse(course, passphrase: key, database: database)
        await refreshSummaries()
        switch res {
        case .synced(let c, _, let recordCount, let pushed, let pulled):
            perCourseCloudCounts[c] = recordCount
            let now = Date()
            lastSyncedAt = now
            cloudSyncState = .synced(now, summary: "\(course.shortName)：拉取 \(pulled) · 推送 \(pushed)")
        case .failed(_, let message, _):
            cloudSyncState = .failed(message)
        }
    }

    func syncProgressFromHome() async -> Bool {
        guard isSignedIn else { return false }
        await syncAllCourses(silent: false)
        homeBannerDismissTask?.cancel()
        switch cloudSyncState {
        case .synced(_, let summary):
            homeSyncBanner = ("已同步 · \(summary)", false)
        case .failed(let message):
            homeSyncBanner = (message, true)
        default:
            break
        }
        homeBannerDismissTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(3500))
            guard !Task.isCancelled else { return }
            self?.homeSyncBanner = nil
        }
        return true
    }

    func disconnectPassphrase() {
        autoSyncTask?.cancel()
        autoSyncTask = nil
        try? passphraseStore.delete()
        activePassphrase = nil
        syncPassphraseHint = nil
        isSignedIn = false
        perCourseCloudCounts = [:]
        lastSyncedAt = nil
        cloudSyncState = .idle
        if let database {
            Task {
                try? await database.resetSyncCursors()
            }
        }
    }

    // MARK: - GitHub Question Bank OTA

    func checkGitHubUpdates() async {
        guard updateState != .checking else { return }
        updateState = .checking
        let result = await updater.checkForUpdates(preference: updatePreference)
        lastCheckedAt = Date()
        switch result {
        case .upToDate(let version, let channel):
            updateState = .upToDate(version: version, channel: channel)
        case .updated(let count, let version, let channel):
            loadInitialContent()
            updateState = .updated(changedFiles: count, version: version, channel: channel)
        case .failed(let message):
            updateState = .failed(message)
        }
    }

    func resetOverlayToBundled() async {
        do {
            try await updater.clearOverlay()
            loadInitialContent()
            updateState = .idle
        } catch {
            updateState = .failed("重置本地更新缓存失败：\(error.localizedDescription)")
        }
    }

    func courseEntry(for id: CourseID) -> CourseIndexEntry? {
        contentIndex?.courses.first(where: { $0.id == id })
    }
}
