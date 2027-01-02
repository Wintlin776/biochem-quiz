import Foundation
import SQLite3

public struct StudyPreferences: Codable, Sendable, Equatable {
    public var autoNext: Bool
    public var autoNextDelayMs: Int
    public var fontSizeScale: Double
    public var srsPreset: SRSPreset
    public var examDate: String
    public var languageMode: QuestionLanguageMode
    public var hideOutOfScope: Bool
    public var examAnswerMode: ExamAnswerMode
    public var examAutoNextOnCorrect: Bool
    public var englishFont: EnglishFontStyle
    public var chineseFont: ChineseFontStyle

    public init(
        autoNext: Bool = false,
        autoNextDelayMs: Int = 650,
        fontSizeScale: Double = 1.0,
        srsPreset: SRSPreset = .standard,
        examDate: String = "",
        languageMode: QuestionLanguageMode = .zh,
        hideOutOfScope: Bool = true,
        examAnswerMode: ExamAnswerMode = .afterSubmit,
        examAutoNextOnCorrect: Bool = false,
        englishFont: EnglishFontStyle = .baskerville,
        chineseFont: ChineseFontStyle = .system
    ) {
        self.autoNext = autoNext
        self.autoNextDelayMs = autoNextDelayMs
        self.fontSizeScale = fontSizeScale
        self.srsPreset = srsPreset
        self.examDate = examDate
        self.languageMode = languageMode
        self.hideOutOfScope = hideOutOfScope
        self.examAnswerMode = examAnswerMode
        self.examAutoNextOnCorrect = examAutoNextOnCorrect
        self.englishFont = englishFont
        self.chineseFont = chineseFont
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.autoNext = try container.decodeIfPresent(Bool.self, forKey: .autoNext) ?? false
        self.autoNextDelayMs = try container.decodeIfPresent(Int.self, forKey: .autoNextDelayMs) ?? 650
        self.fontSizeScale = try container.decodeIfPresent(Double.self, forKey: .fontSizeScale) ?? 1.0
        self.srsPreset = try container.decodeIfPresent(SRSPreset.self, forKey: .srsPreset) ?? .standard
        self.examDate = try container.decodeIfPresent(String.self, forKey: .examDate) ?? ""
        self.languageMode = try container.decodeIfPresent(QuestionLanguageMode.self, forKey: .languageMode) ?? .zh
        self.hideOutOfScope = try container.decodeIfPresent(Bool.self, forKey: .hideOutOfScope) ?? true
        self.examAnswerMode = try container.decodeIfPresent(ExamAnswerMode.self, forKey: .examAnswerMode) ?? .afterSubmit
        self.examAutoNextOnCorrect = try container.decodeIfPresent(Bool.self, forKey: .examAutoNextOnCorrect) ?? false
        self.englishFont = try container.decodeIfPresent(EnglishFontStyle.self, forKey: .englishFont) ?? .baskerville
        self.chineseFont = try container.decodeIfPresent(ChineseFontStyle.self, forKey: .chineseFont) ?? .system
    }
}

public struct CourseLastSession: Codable, Sendable, Equatable {
    public var chapter: Int
    public var questionId: String
    public var updatedAt: Double

    public init(chapter: Int, questionId: String, updatedAt: Double) {
        self.chapter = chapter
        self.questionId = questionId
        self.updatedAt = updatedAt
    }
}

public struct CourseSavedSummary: Sendable, Equatable {
    public let done: Int
    public let mastered: Int
    public let wrong: Int
    public let fuzzy: Int
    public let due: Int
    public let bookmarked: Int
    public let outOfScope: Int

    public init(
        done: Int = 0,
        mastered: Int = 0,
        wrong: Int = 0,
        fuzzy: Int = 0,
        due: Int = 0,
        bookmarked: Int = 0,
        outOfScope: Int = 0
    ) {
        self.done = done
        self.mastered = mastered
        self.wrong = wrong
        self.fuzzy = fuzzy
        self.due = due
        self.bookmarked = bookmarked
        self.outOfScope = outOfScope
    }
}

public struct QuestionSearchHit: Sendable, Equatable, Identifiable {
    public var id: String { "\(course.rawValue)::\(questionId)" }
    public let course: CourseID
    public let chapter: Int
    public let questionId: String
    public let subType: String
    public let stemPreview: String

    public init(course: CourseID, chapter: Int, questionId: String, subType: String, stemPreview: String) {
        self.course = course
        self.chapter = chapter
        self.questionId = questionId
        self.subType = subType
        self.stemPreview = stemPreview
    }
}

public struct CourseSyncState: Sendable, Equatable {
    public let memory: MemorySnapshot
    public let dirtyRecordIDs: Set<String>
    public let syncRev: Int64
    public let syncEpoch: Int64
    public let hasDirtyMeta: Bool

    public init(
        memory: MemorySnapshot,
        dirtyRecordIDs: Set<String>,
        syncRev: Int64,
        syncEpoch: Int64,
        hasDirtyMeta: Bool = false
    ) {
        self.memory = memory
        self.dirtyRecordIDs = dirtyRecordIDs
        self.syncRev = syncRev
        self.syncEpoch = syncEpoch
        self.hasDirtyMeta = hasDirtyMeta
    }
}

public enum StudyDatabaseError: Error, LocalizedError, Sendable {
    case openFailed(String)
    case executionFailed(String)
    case prepareFailed(String)

    public var errorDescription: String? {
        switch self {
        case .openFailed(let msg): "无法打开本地学习数据库：\(msg)"
        case .executionFailed(let msg): "数据库执行失败：\(msg)"
        case .prepareFailed(let msg): "数据库语句准备失败：\(msg)"
        }
    }
}

private let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private final class SQLiteHandle: @unchecked Sendable {
    let pointer: OpaquePointer

    init(_ pointer: OpaquePointer) {
        self.pointer = pointer
    }

    deinit {
        sqlite3_close(pointer)
    }
}

/// Local-first embedded SQLite3 store + FTS5 trigram search index for all 5 courses.
/// Stored separately from `MedQuizContent/` so OTA question-bank updates never touch user data.
public actor StudyDatabase {
    private let handle: SQLiteHandle
    private var db: OpaquePointer { handle.pointer }
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public let databasePath: String

    public static func defaultDatabaseURL() -> URL {
        let fm = FileManager.default
        let appSupport = (try? fm.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )) ?? fm.temporaryDirectory
        let dir = appSupport.appendingPathComponent("MedQuizUserData", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("study.sqlite", isDirectory: false)
    }

    public init(url: URL? = nil) throws {
        let targetURL = url ?? Self.defaultDatabaseURL()
        self.databasePath = targetURL.path
        let fm = FileManager.default
        try fm.createDirectory(at: targetURL.deletingLastPathComponent(), withIntermediateDirectories: true)

        var handle: OpaquePointer?
        let rc = sqlite3_open_v2(
            targetURL.path,
            &handle,
            SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
            nil
        )
        guard rc == SQLITE_OK, let rawHandle = handle else {
            let msg = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "code \(rc)"
            if let handle { sqlite3_close(handle) }
            throw StudyDatabaseError.openFailed(msg)
        }
        self.handle = SQLiteHandle(rawHandle)
        try Self.initializeSchema(db: rawHandle)
    }

    public init(inMemory: Bool) throws {
        self.databasePath = ":memory:"
        var handle: OpaquePointer?
        let rc = sqlite3_open(":memory:", &handle)
        guard rc == SQLITE_OK, let rawHandle = handle else {
            let msg = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "code \(rc)"
            if let handle { sqlite3_close(handle) }
            throw StudyDatabaseError.openFailed(msg)
        }
        self.handle = SQLiteHandle(rawHandle)
        try Self.initializeSchema(db: rawHandle)
    }

    private static func initializeSchema(db: OpaquePointer) throws {
        let sql = """
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS study_records (
            course TEXT NOT NULL,
            qid TEXT NOT NULL,
            status TEXT NOT NULL,
            updated_at REAL NOT NULL,
            next_review_at REAL NOT NULL,
            bookmarked INTEGER NOT NULL,
            wrong_resolved INTEGER NOT NULL,
            out_of_scope INTEGER NOT NULL,
            body_json TEXT NOT NULL,
            dirty INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY(course, qid)
        );
        CREATE INDEX IF NOT EXISTS idx_records_course_status ON study_records(course, status);
        CREATE INDEX IF NOT EXISTS idx_records_course_due ON study_records(course, next_review_at);
        CREATE INDEX IF NOT EXISTS idx_records_course_bookmark ON study_records(course, bookmarked);

        CREATE TABLE IF NOT EXISTS course_state (
            course TEXT PRIMARY KEY,
            prefs_json TEXT NOT NULL DEFAULT '{}',
            last_session_json TEXT NOT NULL DEFAULT '{}',
            exam_history_json TEXT NOT NULL DEFAULT '[]',
            updated_at REAL NOT NULL DEFAULT 0,
            prefs_updated_at REAL NOT NULL DEFAULT 0,
            global_prefs_updated_at REAL NOT NULL DEFAULT 0,
            course_prefs_updated_at REAL NOT NULL DEFAULT 0,
            session_updated_at REAL NOT NULL DEFAULT 0,
            sync_rev INTEGER NOT NULL DEFAULT 0,
            sync_epoch INTEGER NOT NULL DEFAULT 0,
            meta_dirty INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS global_prefs (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            prefs_json TEXT NOT NULL,
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS search_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS question_fts USING fts5(
            course UNINDEXED,
            chapter UNINDEXED,
            qid UNINDEXED,
            sub_type UNINDEXED,
            stem_preview UNINDEXED,
            content_zh,
            content_en,
            tokenize='trigram'
        );
        """
        try executeStatic(db: db, sql: sql)
        try ensureCourseStateMetaDirtyColumn(db: db)
    }

    private static func ensureCourseStateMetaDirtyColumn(db: OpaquePointer) throws {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, "PRAGMA table_info(course_state);", -1, &stmt, nil) == SQLITE_OK,
              let stmt else {
            return
        }
        defer { sqlite3_finalize(stmt) }
        var hasMetaDirty = false
        while sqlite3_step(stmt) == SQLITE_ROW {
            if let namePtr = sqlite3_column_text(stmt, 1),
               String(cString: namePtr) == "meta_dirty" {
                hasMetaDirty = true
                break
            }
        }
        if !hasMetaDirty {
            try executeStatic(db: db, sql: "ALTER TABLE course_state ADD COLUMN meta_dirty INTEGER NOT NULL DEFAULT 0;")
        }
    }

    // MARK: - Records

    public func loadRecords(course: CourseID) throws -> [String: StudyRecord] {
        let sql = "SELECT qid, body_json FROM study_records WHERE course = ?;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)

        var records: [String: StudyRecord] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let qidPtr = sqlite3_column_text(stmt, 0),
                  let bodyPtr = sqlite3_column_text(stmt, 1) else {
                continue
            }
            let qid = String(cString: qidPtr)
            let bodyData = Data(String(cString: bodyPtr).utf8)
            if let rec = try? decoder.decode(StudyRecord.self, from: bodyData) {
                records[qid] = rec
            }
        }
        return records
    }

    public func saveRecord(
        course: CourseID,
        qid: String,
        record: StudyRecord,
        markDirty: Bool = true
    ) throws {
        let bodyData = try encoder.encode(record)
        let bodyString = String(decoding: bodyData, as: UTF8.self)
        let sql = """
        INSERT INTO study_records(
            course, qid, status, updated_at, next_review_at,
            bookmarked, wrong_resolved, out_of_scope, body_json, dirty
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(course, qid) DO UPDATE SET
            status = excluded.status,
            updated_at = excluded.updated_at,
            next_review_at = excluded.next_review_at,
            bookmarked = excluded.bookmarked,
            wrong_resolved = excluded.wrong_resolved,
            out_of_scope = excluded.out_of_scope,
            body_json = excluded.body_json,
            dirty = excluded.dirty;
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)
        bindText(stmt, index: 2, value: qid)
        bindText(stmt, index: 3, value: record.status)
        sqlite3_bind_double(stmt, 4, record.updatedAt)
        sqlite3_bind_double(stmt, 5, record.nextReviewAt)
        sqlite3_bind_int(stmt, 6, record.bookmarked ? 1 : 0)
        sqlite3_bind_int(stmt, 7, record.wrongResolved ? 1 : 0)
        sqlite3_bind_int(stmt, 8, record.outOfScope ? 1 : 0)
        bindText(stmt, index: 9, value: bodyString)
        sqlite3_bind_int(stmt, 10, markDirty ? 1 : 0)

        guard sqlite3_step(stmt) == SQLITE_DONE else {
            throw StudyDatabaseError.executionFailed(lastError(db))
        }
    }

    public func saveRecordsBatch(
        course: CourseID,
        records: [String: StudyRecord],
        markDirty: Bool = true
    ) throws {
        guard !records.isEmpty else { return }
        try Self.executeStatic(db: db, sql: "BEGIN IMMEDIATE TRANSACTION;")
        do {
            let sql = """
            INSERT INTO study_records(
                course, qid, status, updated_at, next_review_at,
                bookmarked, wrong_resolved, out_of_scope, body_json, dirty
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(course, qid) DO UPDATE SET
                status = excluded.status,
                updated_at = excluded.updated_at,
                next_review_at = excluded.next_review_at,
                bookmarked = excluded.bookmarked,
                wrong_resolved = excluded.wrong_resolved,
                out_of_scope = excluded.out_of_scope,
                body_json = excluded.body_json,
                dirty = excluded.dirty;
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            defer { sqlite3_finalize(stmt) }
            for (qid, record) in records {
                let bodyData = try encoder.encode(record)
                let bodyString = String(decoding: bodyData, as: UTF8.self)
                sqlite3_reset(stmt)
                sqlite3_clear_bindings(stmt)
                bindText(stmt, index: 1, value: course.rawValue)
                bindText(stmt, index: 2, value: qid)
                bindText(stmt, index: 3, value: record.status)
                sqlite3_bind_double(stmt, 4, record.updatedAt)
                sqlite3_bind_double(stmt, 5, record.nextReviewAt)
                sqlite3_bind_int(stmt, 6, record.bookmarked ? 1 : 0)
                sqlite3_bind_int(stmt, 7, record.wrongResolved ? 1 : 0)
                sqlite3_bind_int(stmt, 8, record.outOfScope ? 1 : 0)
                bindText(stmt, index: 9, value: bodyString)
                sqlite3_bind_int(stmt, 10, markDirty ? 1 : 0)
                guard sqlite3_step(stmt) == SQLITE_DONE else {
                    throw StudyDatabaseError.executionFailed(lastError(db))
                }
            }
            try Self.executeStatic(db: db, sql: "COMMIT;")
        } catch {
            try? Self.executeStatic(db: db, sql: "ROLLBACK;")
            throw error
        }
    }

    public func loadAllRecordsByCourse() throws -> [CourseID: [String: StudyRecord]] {
        let sql = "SELECT course, qid, body_json FROM study_records;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        var out: [CourseID: [String: StudyRecord]] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let course = CourseID(rawValue: String(cString: cPtr)),
                  let qPtr = sqlite3_column_text(stmt, 1),
                  let bPtr = sqlite3_column_text(stmt, 2) else {
                continue
            }
            let qid = String(cString: qPtr)
            if let rec = try? decoder.decode(StudyRecord.self, from: Data(String(cString: bPtr).utf8)) {
                out[course, default: [:]][qid] = rec
            }
        }
        return out
    }

    public func loadExamHistory(course: CourseID) throws -> [ExamHistoryEntry] {
        let sql = "SELECT exam_history_json FROM course_state WHERE course = ?;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)
        guard sqlite3_step(stmt) == SQLITE_ROW, let ptr = sqlite3_column_text(stmt, 0) else {
            return []
        }
        return (try? decoder.decode([ExamHistoryEntry].self, from: Data(String(cString: ptr).utf8))) ?? []
    }

    public func loadAllExamHistory() throws -> [CourseID: [ExamHistoryEntry]] {
        let sql = "SELECT course, exam_history_json FROM course_state;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        var out: [CourseID: [ExamHistoryEntry]] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let course = CourseID(rawValue: String(cString: cPtr)),
                  let ePtr = sqlite3_column_text(stmt, 1) else {
                continue
            }
            if let entries = try? decoder.decode([ExamHistoryEntry].self, from: Data(String(cString: ePtr).utf8)) {
                out[course] = entries
            }
        }
        return out
    }

    @discardableResult
    public func saveExamHistoryEntry(
        course: CourseID,
        entry: ExamHistoryEntry,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) throws -> [ExamHistoryEntry] {
        let existing = try loadExamHistory(course: course)
        let merged = SyncMerge.mergeExamHistory(existing, [entry], limit: 20)
        let json = String(decoding: try encoder.encode(merged), as: UTF8.self)
        let sql = """
        INSERT INTO course_state(course, exam_history_json, updated_at, meta_dirty)
        VALUES(?, ?, ?, 1)
        ON CONFLICT(course) DO UPDATE SET
            exam_history_json = excluded.exam_history_json,
            updated_at = MAX(course_state.updated_at, excluded.updated_at),
            meta_dirty = 1;
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)
        bindText(stmt, index: 2, value: json)
        sqlite3_bind_double(stmt, 3, nowMs)
        guard sqlite3_step(stmt) == SQLITE_DONE else {
            throw StudyDatabaseError.executionFailed(lastError(db))
        }
        return merged
    }

    public func loadAllCourseSummaries(nowMs: Double = Date().timeIntervalSince1970 * 1000.0) throws -> [CourseID: CourseSavedSummary] {
        let sql = """
        SELECT
            course,
            SUM(CASE WHEN status != 'unseen' THEN 1 ELSE 0 END),
            SUM(CASE WHEN status IN ('correct', 'mastered') THEN 1 ELSE 0 END),
            SUM(CASE WHEN status IN ('wrong', 'unmastered') THEN 1 ELSE 0 END),
            SUM(CASE WHEN status = 'fuzzy' THEN 1 ELSE 0 END),
            SUM(CASE WHEN status != 'unseen' AND next_review_at > 0 AND next_review_at <= ? THEN 1 ELSE 0 END),
            SUM(CASE WHEN bookmarked = 1 THEN 1 ELSE 0 END),
            SUM(CASE WHEN out_of_scope = 1 THEN 1 ELSE 0 END)
        FROM study_records
        GROUP BY course;
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_double(stmt, 1, nowMs)

        var out: [CourseID: CourseSavedSummary] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let course = CourseID(rawValue: String(cString: cPtr)) else {
                continue
            }
            out[course] = CourseSavedSummary(
                done: Int(sqlite3_column_int64(stmt, 1)),
                mastered: Int(sqlite3_column_int64(stmt, 2)),
                wrong: Int(sqlite3_column_int64(stmt, 3)),
                fuzzy: Int(sqlite3_column_int64(stmt, 4)),
                due: Int(sqlite3_column_int64(stmt, 5)),
                bookmarked: Int(sqlite3_column_int64(stmt, 6)),
                outOfScope: Int(sqlite3_column_int64(stmt, 7))
            )
        }
        return out
    }

    public func loadDueAndWrongItems(nowMs: Double = Date().timeIntervalSince1970 * 1000.0) throws -> [CourseID: [String: StudyRecord]] {
        let sql = """
        SELECT course, qid, body_json
        FROM study_records
        WHERE status IN ('wrong', 'unmastered', 'fuzzy')
           OR bookmarked = 1
           OR (status != 'unseen' AND next_review_at > 0 AND next_review_at <= ?);
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_double(stmt, 1, nowMs)

        var out: [CourseID: [String: StudyRecord]] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let course = CourseID(rawValue: String(cString: cPtr)),
                  let qPtr = sqlite3_column_text(stmt, 1),
                  let bPtr = sqlite3_column_text(stmt, 2) else {
                continue
            }
            let qid = String(cString: qPtr)
            if let rec = try? decoder.decode(StudyRecord.self, from: Data(String(cString: bPtr).utf8)) {
                out[course, default: [:]][qid] = rec
            }
        }
        return out
    }

    // MARK: - Preferences & Last Session

    public func loadGlobalPrefs() throws -> StudyPreferences {
        let sql = "SELECT prefs_json FROM global_prefs WHERE id = 1;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        if sqlite3_step(stmt) == SQLITE_ROW, let ptr = sqlite3_column_text(stmt, 0) {
            if let prefs = try? decoder.decode(StudyPreferences.self, from: Data(String(cString: ptr).utf8)) {
                return prefs
            }
        }
        return StudyPreferences()
    }

    public func saveGlobalPrefs(_ prefs: StudyPreferences, updatedAt: Double = Date().timeIntervalSince1970 * 1000.0) throws {
        let json = String(decoding: try encoder.encode(prefs), as: UTF8.self)
        let sql = """
        INSERT INTO global_prefs(id, prefs_json, updated_at) VALUES(1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at;
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: json)
        sqlite3_bind_double(stmt, 2, updatedAt)
        guard sqlite3_step(stmt) == SQLITE_DONE else {
            throw StudyDatabaseError.executionFailed(lastError(db))
        }
    }

    public func loadLastSession(course: CourseID) throws -> CourseLastSession? {
        let sql = "SELECT last_session_json FROM course_state WHERE course = ?;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)
        guard sqlite3_step(stmt) == SQLITE_ROW, let ptr = sqlite3_column_text(stmt, 0) else {
            return nil
        }
        let data = Data(String(cString: ptr).utf8)
        let decoded = try? decoder.decode(CourseLastSession.self, from: data)
        return (decoded?.questionId.isEmpty == false) ? decoded : nil
    }

    public func loadAllLastSessions() throws -> [CourseID: CourseLastSession] {
        let sql = "SELECT course, last_session_json FROM course_state;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        var out: [CourseID: CourseLastSession] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let course = CourseID(rawValue: String(cString: cPtr)),
                  let sPtr = sqlite3_column_text(stmt, 1) else {
                continue
            }
            let data = Data(String(cString: sPtr).utf8)
            if let decoded = try? decoder.decode(CourseLastSession.self, from: data),
               !decoded.questionId.isEmpty {
                out[course] = decoded
            }
        }
        return out
    }

    public func saveLastSession(course: CourseID, session: CourseLastSession) throws {
        let json = String(decoding: try encoder.encode(session), as: UTF8.self)
        let sql = """
        INSERT INTO course_state(course, last_session_json, session_updated_at, updated_at)
        VALUES(?, ?, ?, ?)
        ON CONFLICT(course) DO UPDATE SET
            last_session_json = excluded.last_session_json,
            session_updated_at = excluded.session_updated_at,
            updated_at = MAX(course_state.updated_at, excluded.updated_at);
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: course.rawValue)
        bindText(stmt, index: 2, value: json)
        sqlite3_bind_double(stmt, 3, session.updatedAt)
        sqlite3_bind_double(stmt, 4, session.updatedAt)
        guard sqlite3_step(stmt) == SQLITE_DONE else {
            throw StudyDatabaseError.executionFailed(lastError(db))
        }
    }

    // MARK: - Cloud Sync State

    public func loadCourseSyncState(course: CourseID) throws -> CourseSyncState {
        var records: [String: JSONValue] = [:]
        var dirtyIDs = Set<String>()

        let recSQL = "SELECT qid, body_json, dirty FROM study_records WHERE course = ?;"
        var recStmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, recSQL, -1, &recStmt, nil) == SQLITE_OK, let recStmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(recStmt) }
        bindText(recStmt, index: 1, value: course.rawValue)

        while sqlite3_step(recStmt) == SQLITE_ROW {
            guard let qPtr = sqlite3_column_text(recStmt, 0),
                  let bPtr = sqlite3_column_text(recStmt, 1) else {
                continue
            }
            let qid = String(cString: qPtr)
            let data = Data(String(cString: bPtr).utf8)
            if let value = try? decoder.decode(JSONValue.self, from: data) {
                records[qid] = value
                if sqlite3_column_int(recStmt, 2) != 0 {
                    dirtyIDs.insert(qid)
                }
            }
        }

        var prefs: [String: JSONValue] = [:]
        var lastSession: [String: JSONValue] = [:]
        var examHistory: [ExamHistoryEntry] = []
        var updatedAt: Double = 0
        var prefsUpdatedAt: Double = 0
        var globalPrefsUpdatedAt: Double = 0
        var coursePrefsUpdatedAt: Double = 0
        var sessionUpdatedAt: Double = 0
        var syncRev: Int64 = 0
        var syncEpoch: Int64 = 0
        var hasDirtyMeta = false

        let stateSQL = """
        SELECT prefs_json, last_session_json, exam_history_json,
               updated_at, prefs_updated_at, global_prefs_updated_at,
               course_prefs_updated_at, session_updated_at, sync_rev, sync_epoch, meta_dirty
        FROM course_state WHERE course = ?;
        """
        var stateStmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, stateSQL, -1, &stateStmt, nil) == SQLITE_OK, let stateStmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stateStmt) }
        bindText(stateStmt, index: 1, value: course.rawValue)

        if sqlite3_step(stateStmt) == SQLITE_ROW {
            if let pPtr = sqlite3_column_text(stateStmt, 0),
               let pObj = try? decoder.decode([String: JSONValue].self, from: Data(String(cString: pPtr).utf8)) {
                prefs = pObj
            }
            if let sPtr = sqlite3_column_text(stateStmt, 1),
               let sObj = try? decoder.decode([String: JSONValue].self, from: Data(String(cString: sPtr).utf8)) {
                lastSession = sObj
            }
            if let ePtr = sqlite3_column_text(stateStmt, 2),
               let eArr = try? decoder.decode([ExamHistoryEntry].self, from: Data(String(cString: ePtr).utf8)) {
                examHistory = eArr
            }
            updatedAt = sqlite3_column_double(stateStmt, 3)
            prefsUpdatedAt = sqlite3_column_double(stateStmt, 4)
            globalPrefsUpdatedAt = sqlite3_column_double(stateStmt, 5)
            coursePrefsUpdatedAt = sqlite3_column_double(stateStmt, 6)
            sessionUpdatedAt = sqlite3_column_double(stateStmt, 7)
            syncRev = sqlite3_column_int64(stateStmt, 8)
            syncEpoch = sqlite3_column_int64(stateStmt, 9)
            hasDirtyMeta = sqlite3_column_int(stateStmt, 10) != 0
        }

        let memory = MemorySnapshot(
            version: 1,
            updatedAt: updatedAt,
            prefsUpdatedAt: prefsUpdatedAt,
            globalPrefsUpdatedAt: globalPrefsUpdatedAt,
            coursePrefsUpdatedAt: coursePrefsUpdatedAt,
            sessionUpdatedAt: sessionUpdatedAt,
            records: records,
            prefs: prefs,
            lastSession: lastSession,
            examHistory: examHistory
        )
        return CourseSyncState(
            memory: memory,
            dirtyRecordIDs: dirtyIDs,
            syncRev: syncRev,
            syncEpoch: syncEpoch,
            hasDirtyMeta: hasDirtyMeta
        )
    }

    public func applySyncedCourseState(
        course: CourseID,
        merged: MemorySnapshot,
        sentUpdatedAtByID: [String: Double],
        clearedDirtyIDs: Set<String>,
        newRev: Int64,
        newEpoch: Int64,
        reset: Bool
    ) throws {
        try Self.executeStatic(db: db, sql: "BEGIN IMMEDIATE TRANSACTION;")
        do {
            // Detect records edited concurrently while the network sync was in flight.
            var inFlightEdits: [String: StudyRecord] = [:]
            let currentSQL = "SELECT qid, updated_at, body_json FROM study_records WHERE course = ? AND dirty = 1;"
            var curStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, currentSQL, -1, &curStmt, nil) == SQLITE_OK, let curStmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            bindText(curStmt, index: 1, value: course.rawValue)
            while sqlite3_step(curStmt) == SQLITE_ROW {
                guard let qPtr = sqlite3_column_text(curStmt, 0),
                      let bPtr = sqlite3_column_text(curStmt, 2) else {
                    continue
                }
                let qid = String(cString: qPtr)
                let curUpdated = sqlite3_column_double(curStmt, 1)
                let sentTs = sentUpdatedAtByID[qid]
                let wasEditedInFlight = !clearedDirtyIDs.contains(qid) || (sentTs != nil && curUpdated > sentTs!) || sentTs == nil
                if wasEditedInFlight,
                   let rec = try? decoder.decode(StudyRecord.self, from: Data(String(cString: bPtr).utf8)) {
                    inFlightEdits[qid] = rec
                }
            }
            sqlite3_finalize(curStmt)

            if reset {
                var keepIDs = Set(merged.records.keys)
                keepIDs.formUnion(inFlightEdits.keys)
                let allSQL = "SELECT qid FROM study_records WHERE course = ?;"
                var allStmt: OpaquePointer?
                guard sqlite3_prepare_v2(db, allSQL, -1, &allStmt, nil) == SQLITE_OK, let allStmt else {
                    throw StudyDatabaseError.prepareFailed(lastError(db))
                }
                bindText(allStmt, index: 1, value: course.rawValue)
                var toDelete: [String] = []
                while sqlite3_step(allStmt) == SQLITE_ROW {
                    if let qPtr = sqlite3_column_text(allStmt, 0) {
                        let qid = String(cString: qPtr)
                        if !keepIDs.contains(qid) {
                            toDelete.append(qid)
                        }
                    }
                }
                sqlite3_finalize(allStmt)

                if !toDelete.isEmpty {
                    let delSQL = "DELETE FROM study_records WHERE course = ? AND qid = ?;"
                    var delStmt: OpaquePointer?
                    guard sqlite3_prepare_v2(db, delSQL, -1, &delStmt, nil) == SQLITE_OK, let delStmt else {
                        throw StudyDatabaseError.prepareFailed(lastError(db))
                    }
                    defer { sqlite3_finalize(delStmt) }
                    for qid in toDelete {
                        sqlite3_reset(delStmt)
                        sqlite3_clear_bindings(delStmt)
                        bindText(delStmt, index: 1, value: course.rawValue)
                        bindText(delStmt, index: 2, value: qid)
                        guard sqlite3_step(delStmt) == SQLITE_DONE else {
                            throw StudyDatabaseError.executionFailed(lastError(db))
                        }
                    }
                }
            }

            let upsertSQL = """
            INSERT INTO study_records(
                course, qid, status, updated_at, next_review_at,
                bookmarked, wrong_resolved, out_of_scope, body_json, dirty
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(course, qid) DO UPDATE SET
                status = excluded.status,
                updated_at = excluded.updated_at,
                next_review_at = excluded.next_review_at,
                bookmarked = excluded.bookmarked,
                wrong_resolved = excluded.wrong_resolved,
                out_of_scope = excluded.out_of_scope,
                body_json = excluded.body_json,
                dirty = excluded.dirty;
            """
            var upStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, upsertSQL, -1, &upStmt, nil) == SQLITE_OK, let upStmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            defer { sqlite3_finalize(upStmt) }

            for (qid, jsonVal) in merged.records {
                // Keep in-flight edits untouched and dirty.
                if inFlightEdits[qid] != nil { continue }
                guard let obj = jsonVal.objectValue else { continue }
                let rec = StudyRecord(dictionary: obj)
                let bodyString = String(decoding: try encoder.encode(jsonVal), as: UTF8.self)
                sqlite3_reset(upStmt)
                sqlite3_clear_bindings(upStmt)
                bindText(upStmt, index: 1, value: course.rawValue)
                bindText(upStmt, index: 2, value: qid)
                bindText(upStmt, index: 3, value: rec.status)
                sqlite3_bind_double(upStmt, 4, rec.updatedAt)
                sqlite3_bind_double(upStmt, 5, rec.nextReviewAt)
                sqlite3_bind_int(upStmt, 6, rec.bookmarked ? 1 : 0)
                sqlite3_bind_int(upStmt, 7, rec.wrongResolved ? 1 : 0)
                sqlite3_bind_int(upStmt, 8, rec.outOfScope ? 1 : 0)
                bindText(upStmt, index: 9, value: bodyString)
                sqlite3_bind_int(upStmt, 10, 0)
                guard sqlite3_step(upStmt) == SQLITE_DONE else {
                    throw StudyDatabaseError.executionFailed(lastError(db))
                }
            }

            let prefsJSON = String(decoding: try encoder.encode(merged.prefs), as: UTF8.self)
            let sessionJSON = String(decoding: try encoder.encode(merged.lastSession), as: UTF8.self)
            let examsJSON = String(decoding: try encoder.encode(merged.examHistory), as: UTF8.self)
            let stateUpSQL = """
            INSERT INTO course_state(
                course, prefs_json, last_session_json, exam_history_json,
                updated_at, prefs_updated_at, global_prefs_updated_at,
                course_prefs_updated_at, session_updated_at, sync_rev, sync_epoch, meta_dirty
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            ON CONFLICT(course) DO UPDATE SET
                prefs_json = excluded.prefs_json,
                last_session_json = excluded.last_session_json,
                exam_history_json = excluded.exam_history_json,
                updated_at = excluded.updated_at,
                prefs_updated_at = excluded.prefs_updated_at,
                global_prefs_updated_at = excluded.global_prefs_updated_at,
                course_prefs_updated_at = excluded.course_prefs_updated_at,
                session_updated_at = excluded.session_updated_at,
                sync_rev = excluded.sync_rev,
                sync_epoch = excluded.sync_epoch,
                meta_dirty = 0;
            """
            var stStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, stateUpSQL, -1, &stStmt, nil) == SQLITE_OK, let stStmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            defer { sqlite3_finalize(stStmt) }
            bindText(stStmt, index: 1, value: course.rawValue)
            bindText(stStmt, index: 2, value: prefsJSON)
            bindText(stStmt, index: 3, value: sessionJSON)
            bindText(stStmt, index: 4, value: examsJSON)
            sqlite3_bind_double(stStmt, 5, merged.updatedAt)
            sqlite3_bind_double(stStmt, 6, merged.prefsUpdatedAt)
            sqlite3_bind_double(stStmt, 7, merged.globalPrefsUpdatedAt ?? merged.prefsUpdatedAt)
            sqlite3_bind_double(stStmt, 8, merged.coursePrefsUpdatedAt ?? merged.prefsUpdatedAt)
            sqlite3_bind_double(stStmt, 9, merged.sessionUpdatedAt)
            sqlite3_bind_int64(stStmt, 10, newRev)
            sqlite3_bind_int64(stStmt, 11, newEpoch)
            guard sqlite3_step(stStmt) == SQLITE_DONE else {
                throw StudyDatabaseError.executionFailed(lastError(db))
            }

            try Self.executeStatic(db: db, sql: "COMMIT;")
        } catch {
            try? Self.executeStatic(db: db, sql: "ROLLBACK;")
            throw error
        }
    }

    public func markSyncCursor(
        course: CourseID,
        clearedDirtyIDs: Set<String>,
        sentUpdatedAtByID: [String: Double],
        newRev: Int64,
        newEpoch: Int64?
    ) throws {
        try Self.executeStatic(db: db, sql: "BEGIN IMMEDIATE TRANSACTION;")
        do {
            let clearSQL = "UPDATE study_records SET dirty = 0 WHERE course = ? AND qid = ? AND updated_at <= ?;"
            var cStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, clearSQL, -1, &cStmt, nil) == SQLITE_OK, let cStmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            defer { sqlite3_finalize(cStmt) }
            for qid in clearedDirtyIDs {
                guard let ts = sentUpdatedAtByID[qid] else { continue }
                sqlite3_reset(cStmt)
                sqlite3_clear_bindings(cStmt)
                bindText(cStmt, index: 1, value: course.rawValue)
                bindText(cStmt, index: 2, value: qid)
                sqlite3_bind_double(cStmt, 3, ts)
                guard sqlite3_step(cStmt) == SQLITE_DONE else {
                    throw StudyDatabaseError.executionFailed(lastError(db))
                }
            }

            if let newEpoch {
                let stSQL = """
                INSERT INTO course_state(course, sync_rev, sync_epoch, meta_dirty) VALUES(?, ?, ?, 0)
                ON CONFLICT(course) DO UPDATE SET sync_rev = excluded.sync_rev, sync_epoch = excluded.sync_epoch, meta_dirty = 0;
                """
                var stStmt: OpaquePointer?
                guard sqlite3_prepare_v2(db, stSQL, -1, &stStmt, nil) == SQLITE_OK, let stStmt else {
                    throw StudyDatabaseError.prepareFailed(lastError(db))
                }
                defer { sqlite3_finalize(stStmt) }
                bindText(stStmt, index: 1, value: course.rawValue)
                sqlite3_bind_int64(stStmt, 2, newRev)
                sqlite3_bind_int64(stStmt, 3, newEpoch)
                guard sqlite3_step(stStmt) == SQLITE_DONE else {
                    throw StudyDatabaseError.executionFailed(lastError(db))
                }
            } else {
                let stSQL = """
                INSERT INTO course_state(course, sync_rev, meta_dirty) VALUES(?, ?, 0)
                ON CONFLICT(course) DO UPDATE SET sync_rev = excluded.sync_rev, meta_dirty = 0;
                """
                var stStmt: OpaquePointer?
                guard sqlite3_prepare_v2(db, stSQL, -1, &stStmt, nil) == SQLITE_OK, let stStmt else {
                    throw StudyDatabaseError.prepareFailed(lastError(db))
                }
                defer { sqlite3_finalize(stStmt) }
                bindText(stStmt, index: 1, value: course.rawValue)
                sqlite3_bind_int64(stStmt, 2, newRev)
                guard sqlite3_step(stStmt) == SQLITE_DONE else {
                    throw StudyDatabaseError.executionFailed(lastError(db))
                }
            }
            try Self.executeStatic(db: db, sql: "COMMIT;")
        } catch {
            try? Self.executeStatic(db: db, sql: "ROLLBACK;")
            throw error
        }
    }

    public func resetSyncCursors() throws {
        try Self.executeStatic(db: db, sql: "UPDATE course_state SET sync_rev = 0, sync_epoch = 0;")
    }

    // MARK: - FTS5 Search Index

    public func ensureSearchIndex(repository: ContentRepository) throws {
        let index = try repository.loadContentIndex()
        let currentHash = getMeta(key: "content_hash")
        if currentHash == index.contentHash {
            return
        }

        try Self.executeStatic(db: db, sql: "BEGIN IMMEDIATE TRANSACTION;")
        do {
            try Self.executeStatic(db: db, sql: "DELETE FROM question_fts;")
            let insertSQL = """
            INSERT INTO question_fts(course, chapter, qid, sub_type, stem_preview, content_zh, content_en)
            VALUES(?, ?, ?, ?, ?, ?, ?);
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, insertSQL, -1, &stmt, nil) == SQLITE_OK, let stmt else {
                throw StudyDatabaseError.prepareFailed(lastError(db))
            }
            defer { sqlite3_finalize(stmt) }

            for courseEntry in index.courses {
                let questions = try repository.loadAllQuestions(courseID: courseEntry.id)
                for q in questions {
                    sqlite3_reset(stmt)
                    sqlite3_clear_bindings(stmt)

                    let zhParts = [
                        q.groupPrompt ?? "",
                        q.stem,
                        q.options?.values.joined(separator: " ") ?? "",
                        q.answer ?? "",
                        q.explanation ?? "",
                        q.subtopic ?? "",
                    ]
                    let enParts = [
                        q.stemEn ?? "",
                        q.optionsEn?.values.joined(separator: " ") ?? "",
                        q.answerEn ?? "",
                        q.explanationEn ?? "",
                    ]
                    let zhPlain = QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse(zhParts.joined(separator: " ")))
                    let enPlain = QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse(enParts.joined(separator: " ")))
                    let rawPreview = QuestionHTMLParser.plainText(from: QuestionHTMLParser.parse(q.stem))
                        .replacingOccurrences(of: "\n", with: " ")
                    let preview = String(rawPreview.prefix(120))

                    bindText(stmt, index: 1, value: courseEntry.id.rawValue)
                    sqlite3_bind_int(stmt, 2, Int32(q.chapter))
                    bindText(stmt, index: 3, value: q.id)
                    bindText(stmt, index: 4, value: q.subType ?? q.type)
                    bindText(stmt, index: 5, value: preview)
                    bindText(stmt, index: 6, value: zhPlain)
                    bindText(stmt, index: 7, value: enPlain)

                    guard sqlite3_step(stmt) == SQLITE_DONE else {
                        throw StudyDatabaseError.executionFailed(lastError(db))
                    }
                }
            }

            try setMeta(key: "content_hash", value: index.contentHash)
            try Self.executeStatic(db: db, sql: "COMMIT;")
        } catch {
            try? Self.executeStatic(db: db, sql: "ROLLBACK;")
            throw error
        }
    }

    public func searchQuestions(
        query rawQuery: String,
        course: CourseID? = nil,
        limit: Int = 60
    ) throws -> [QuestionSearchHit] {
        let query = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return [] }

        let safeLimit = max(1, min(limit, 200))
        let useFTS = query.count >= 3

        let sql: String
        if useFTS {
            if course != nil {
                sql = """
                SELECT course, chapter, qid, sub_type, stem_preview
                FROM question_fts
                WHERE question_fts MATCH ? AND course = ?
                LIMIT ?;
                """
            } else {
                sql = """
                SELECT course, chapter, qid, sub_type, stem_preview
                FROM question_fts
                WHERE question_fts MATCH ?
                LIMIT ?;
                """
            }
        } else {
            if course != nil {
                sql = """
                SELECT course, chapter, qid, sub_type, stem_preview
                FROM question_fts
                WHERE (content_zh LIKE ? OR content_en LIKE ?) AND course = ?
                LIMIT ?;
                """
            } else {
                sql = """
                SELECT course, chapter, qid, sub_type, stem_preview
                FROM question_fts
                WHERE (content_zh LIKE ? OR content_en LIKE ?)
                LIMIT ?;
                """
            }
        }

        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }

        var idx: Int32 = 1
        if useFTS {
            let escaped = query.replacingOccurrences(of: "\"", with: "\"\"")
            bindText(stmt, index: idx, value: "\"\(escaped)\"")
            idx += 1
        } else {
            let pattern = "%\(query)%"
            bindText(stmt, index: idx, value: pattern)
            idx += 1
            bindText(stmt, index: idx, value: pattern)
            idx += 1
        }
        if let course {
            bindText(stmt, index: idx, value: course.rawValue)
            idx += 1
        }
        sqlite3_bind_int(stmt, idx, Int32(safeLimit))

        var hits: [QuestionSearchHit] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let cPtr = sqlite3_column_text(stmt, 0),
                  let cid = CourseID(rawValue: String(cString: cPtr)),
                  let qPtr = sqlite3_column_text(stmt, 2),
                  let sPtr = sqlite3_column_text(stmt, 3),
                  let pPtr = sqlite3_column_text(stmt, 4) else {
                continue
            }
            hits.append(QuestionSearchHit(
                course: cid,
                chapter: Int(sqlite3_column_int(stmt, 1)),
                questionId: String(cString: qPtr),
                subType: String(cString: sPtr),
                stemPreview: String(cString: pPtr)
            ))
        }
        return hits
    }

    // MARK: - Helpers

    private func getMeta(key: String) -> String? {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT value FROM search_meta WHERE key = ?;", -1, &stmt, nil) == SQLITE_OK,
              let stmt else {
            return nil
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: key)
        guard sqlite3_step(stmt) == SQLITE_ROW, let ptr = sqlite3_column_text(stmt, 0) else {
            return nil
        }
        return String(cString: ptr)
    }

    private func setMeta(key: String, value: String) throws {
        let sql = """
        INSERT INTO search_meta(key, value) VALUES(?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value;
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw StudyDatabaseError.prepareFailed(lastError(db))
        }
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: key)
        bindText(stmt, index: 2, value: value)
        guard sqlite3_step(stmt) == SQLITE_DONE else {
            throw StudyDatabaseError.executionFailed(lastError(db))
        }
    }

    private func bindText(_ stmt: OpaquePointer, index: Int32, value: String) {
        sqlite3_bind_text(stmt, index, value, -1, sqliteTransient)
    }

    private func lastError(_ db: OpaquePointer) -> String {
        String(cString: sqlite3_errmsg(db))
    }

    private static func executeStatic(db: OpaquePointer, sql: String) throws {
        var errMsg: UnsafeMutablePointer<CChar>?
        let rc = sqlite3_exec(db, sql, nil, nil, &errMsg)
        if rc != SQLITE_OK {
            let msg = errMsg.map { String(cString: $0) } ?? "SQLite error \(rc)"
            sqlite3_free(errMsg)
            throw StudyDatabaseError.executionFailed(msg)
        }
    }
}
