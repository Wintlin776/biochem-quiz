import Foundation

public struct CourseCloudSummary: Sendable, Equatable {
    public let course: CourseID
    public let recordCount: Int
    public let exists: Bool
    public let rev: Int64

    public init(course: CourseID, recordCount: Int, exists: Bool, rev: Int64) {
        self.course = course
        self.recordCount = recordCount
        self.exists = exists
        self.rev = rev
    }
}

public enum PassphraseVerifyResult: Sendable, Equatable {
    case verified([CourseCloudSummary])
    case failed(message: String, code: String?)
}

public enum PassphraseApplyResult: Sendable, Equatable {
    case submitted(message: String, keyHint: String)
    case failed(message: String, code: String?)
}

public enum CourseSyncResult: Sendable, Equatable {
    case synced(course: CourseID, rev: Int64, recordCount: Int, pushedCount: Int, pulledCount: Int)
    case failed(course: CourseID, message: String, code: String?)
}

public struct FullSyncReport: Sendable, Equatable {
    public let results: [CourseSyncResult]
    public let completedAt: Date

    public var failures: [(CourseID, String)] {
        results.compactMap {
            if case .failed(let c, let msg, _) = $0 { return (c, msg) }
            return nil
        }
    }

    public var totalPulled: Int {
        results.reduce(0) { acc, item in
            if case .synced(_, _, _, _, let pulled) = item { return acc + pulled }
            return acc
        }
    }

    public var totalPushed: Int {
        results.reduce(0) { acc, item in
            if case .synced(_, _, _, let pushed, _) = item { return acc + pushed }
            return acc
        }
    }
}

private struct SyncAPIErrorPayload: Decodable {
    let error: String?
    let code: String?
}

private struct SyncSummaryResponse: Decodable {
    let ok: Bool?
    let backend: String?
    let exists: Bool?
    let rev: Int64?
    let recordCount: Int?
}

private struct SyncDataResponse: Decodable {
    let ok: Bool?
    let backend: String?
    let exists: Bool?
    let rev: Int64?
    let epoch: Int64?
    let reset: Bool?
    let data: MemorySnapshot?
}

private struct SyncUploadEnvelope: Encodable {
    let data: MemorySnapshot
}

private struct PassphraseApplyRequest: Encodable {
    let label: String
    let passphrase: String
}

private struct PassphraseApplyResponse: Decodable {
    let ok: Bool?
    let status: String?
    let keyHint: String?
    let message: String?
}

/// Native D1 cloud sync client matching `functions/_lib/sync.js`, `portal.js`, and
/// `functions/api/passphrase-apply.js`. Sends `X-Sync-Key` without an `Origin` header.
public actor CloudSyncService {
    public let baseURL: String
    private let transport: HTTPTransport
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(
        baseURL: String = "https://biochem-quiz-alo.pages.dev",
        transport: HTTPTransport = URLSessionHTTPTransport()
    ) {
        self.baseURL = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self.transport = transport
    }

    public func verifyPassphrase(
        _ rawKey: String,
        courses: [CourseIndexEntry]
    ) async -> PassphraseVerifyResult {
        let key = PassphraseHelpers.normalized(rawKey)
        guard PassphraseHelpers.isValidLength(key) else {
            return .failed(
                message: "口令长度需在 \(PassphraseHelpers.minLength)～\(PassphraseHelpers.maxLength) 个字符之间",
                code: "invalid_key_length"
            )
        }
        guard !courses.isEmpty else {
            return .failed(message: "未加载到学科配置", code: "no_courses")
        }

        var summaries: [CourseCloudSummary] = []
        var firstError: (String, String?)?

        await withTaskGroup(of: Result<CourseCloudSummary, SyncFailure>.self) { group in
            for course in courses {
                let endpoint = course.syncEndpoint
                let courseID = course.id
                let base = self.baseURL
                let transport = self.transport
                group.addTask {
                    let sep = endpoint.contains("?") ? "&" : "?"
                    guard let url = URL(string: "\(base)\(endpoint)\(sep)summary=1") else {
                        return .failure(SyncFailure(message: "同步地址无效：\(endpoint)", code: "bad_url"))
                    }
                    var req = URLRequest(url: url)
                    req.httpMethod = "GET"
                    req.timeoutInterval = 15
                    req.cachePolicy = .reloadIgnoringLocalCacheData
                    req.setValue(key, forHTTPHeaderField: "X-Sync-Key")
                    do {
                        let (data, resp) = try await transport.send(req)
                        guard (200...299).contains(resp.statusCode) else {
                            let errPayload = try? JSONDecoder().decode(SyncAPIErrorPayload.self, from: data)
                            return .failure(SyncFailure(
                                message: errPayload?.error ?? "校验失败（HTTP \(resp.statusCode)）",
                                code: errPayload?.code
                            ))
                        }
                        let payload = try JSONDecoder().decode(SyncSummaryResponse.self, from: data)
                        guard payload.ok == true, payload.backend == "d1", let rev = payload.rev else {
                            return .failure(SyncFailure(message: "未收到 D1 同步确认", code: "bad_response"))
                        }
                        return .success(CourseCloudSummary(
                            course: courseID,
                            recordCount: payload.recordCount ?? 0,
                            exists: payload.exists ?? false,
                            rev: rev
                        ))
                    } catch {
                        return .failure(SyncFailure(message: "网络异常：\(error.localizedDescription)", code: "network"))
                    }
                }
            }

            for await result in group {
                switch result {
                case .success(let summary):
                    summaries.append(summary)
                case .failure(let err):
                    if firstError == nil {
                        firstError = (err.message, err.code)
                    }
                }
            }
        }

        if let firstError {
            return .failed(message: firstError.0, code: firstError.1)
        }
        let ordered = courses.compactMap { entry in summaries.first(where: { $0.course == entry.id }) }
        return .verified(ordered)
    }

    public func applyPassphrase(label rawLabel: String, passphrase rawKey: String) async -> PassphraseApplyResult {
        let label = rawLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = PassphraseHelpers.normalized(rawKey)
        guard !label.isEmpty, label.count <= 30 else {
            return .failed(message: "请填写 1～30 个字的昵称或备注", code: "invalid_label")
        }
        guard PassphraseHelpers.isValidLength(key) else {
            return .failed(
                message: "口令长度需在 \(PassphraseHelpers.minLength)～\(PassphraseHelpers.maxLength) 个字符之间",
                code: "invalid_key_length"
            )
        }
        guard let url = URL(string: "\(baseURL)/api/passphrase-apply") else {
            return .failed(message: "申请地址无效", code: "bad_url")
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            req.httpBody = try encoder.encode(PassphraseApplyRequest(label: label, passphrase: key))
            let (data, resp) = try await transport.send(req)
            guard (200...299).contains(resp.statusCode) else {
                let errPayload = try? decoder.decode(SyncAPIErrorPayload.self, from: data)
                return .failed(
                    message: errPayload?.error ?? "申请失败（HTTP \(resp.statusCode)）",
                    code: errPayload?.code
                )
            }
            let payload = try decoder.decode(PassphraseApplyResponse.self, from: data)
            return .submitted(
                message: payload.message ?? "申请已提交，请等待管理员批准后使用",
                keyHint: payload.keyHint ?? PassphraseHelpers.mask(key)
            )
        } catch {
            return .failed(message: "网络异常：\(error.localizedDescription)", code: "network")
        }
    }

    public func syncCourse(
        _ course: CourseIndexEntry,
        passphrase rawKey: String,
        database: StudyDatabase
    ) async -> CourseSyncResult {
        let key = PassphraseHelpers.normalized(rawKey)
        guard PassphraseHelpers.isValidLength(key) else {
            return .failed(course: course.id, message: "口令格式无效", code: "invalid_key")
        }

        let state: CourseSyncState
        do {
            state = try await database.loadCourseSyncState(course: course.id)
        } catch {
            return .failed(course: course.id, message: error.localizedDescription, code: "db_read")
        }

        let shouldUpload = !state.dirtyRecordIDs.isEmpty || state.hasDirtyMeta || (state.syncRev == 0 && (!state.memory.records.isEmpty || !state.memory.examHistory.isEmpty))
        let recordsToSend: [String: JSONValue]
        if state.syncRev == 0 {
            recordsToSend = state.memory.records
        } else {
            recordsToSend = state.memory.records.filter { state.dirtyRecordIDs.contains($0.key) }
        }
        var sentUpdatedAtByID: [String: Double] = [:]
        for (qid, val) in recordsToSend {
            sentUpdatedAtByID[qid] = SyncMerge.tsOf(val.objectValue)
        }

        var components = URLComponents(string: "\(baseURL)\(course.syncEndpoint)")
        var queryItems = [URLQueryItem(name: "since", value: String(state.syncRev))]
        if state.syncRev == 0 && state.syncEpoch > 0 {
            queryItems.append(URLQueryItem(name: "base", value: String(state.syncEpoch)))
        }
        components?.queryItems = queryItems
        guard let url = components?.url else {
            return .failed(course: course.id, message: "同步地址无效", code: "bad_url")
        }

        var req = URLRequest(url: url)
        req.httpMethod = shouldUpload ? "PUT" : "GET"
        req.timeoutInterval = 20
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue(key, forHTTPHeaderField: "X-Sync-Key")
        if shouldUpload {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let payloadMemory = MemorySnapshot(
                version: 1,
                updatedAt: state.memory.updatedAt,
                prefsUpdatedAt: state.memory.prefsUpdatedAt,
                globalPrefsUpdatedAt: state.memory.globalPrefsUpdatedAt,
                coursePrefsUpdatedAt: state.memory.coursePrefsUpdatedAt,
                sessionUpdatedAt: state.memory.sessionUpdatedAt,
                records: recordsToSend,
                prefs: state.memory.prefs,
                lastSession: state.memory.lastSession,
                examHistory: state.memory.examHistory
            )
            do {
                req.httpBody = try encoder.encode(SyncUploadEnvelope(data: payloadMemory))
            } catch {
                return .failed(course: course.id, message: "同步编码失败", code: "encode")
            }
        }

        let data: Data
        let resp: HTTPURLResponse
        do {
            (data, resp) = try await transport.send(req)
        } catch {
            return .failed(course: course.id, message: "网络异常：\(error.localizedDescription)", code: "network")
        }

        guard (200...299).contains(resp.statusCode) else {
            let errPayload = try? decoder.decode(SyncAPIErrorPayload.self, from: data)
            return .failed(
                course: course.id,
                message: errPayload?.error ?? "HTTP \(resp.statusCode)",
                code: errPayload?.code
            )
        }

        let reply: SyncDataResponse
        do {
            reply = try decoder.decode(SyncDataResponse.self, from: data)
        } catch {
            return .failed(course: course.id, message: "云端响应格式无效", code: "decode")
        }
        guard reply.ok == true, reply.backend == "d1", let newRev = reply.rev else {
            return .failed(course: course.id, message: "未收到 D1 同步确认", code: "bad_response")
        }

        let clearedDirty = Set(recordsToSend.keys)
        let pushedCount = shouldUpload ? recordsToSend.count : 0

        if let remote = reply.data {
            let isReset = reply.reset ?? false
            let baseMemory: MemorySnapshot
            if isReset {
                // On server reset/import, drop pre-existing records except unsent local edits.
                let unsentOnly = state.memory.records.filter { state.dirtyRecordIDs.contains($0.key) && !clearedDirty.contains($0.key) }
                baseMemory = MemorySnapshot(
                    version: 1,
                    updatedAt: state.memory.updatedAt,
                    prefsUpdatedAt: state.memory.prefsUpdatedAt,
                    globalPrefsUpdatedAt: state.memory.globalPrefsUpdatedAt,
                    coursePrefsUpdatedAt: state.memory.coursePrefsUpdatedAt,
                    sessionUpdatedAt: state.memory.sessionUpdatedAt,
                    records: unsentOnly,
                    prefs: state.memory.prefs,
                    lastSession: state.memory.lastSession,
                    examHistory: []
                )
            } else {
                baseMemory = state.memory
            }
            let merged = SyncMerge.mergeMemories(baseMemory, remote)
            let newEpoch = reply.epoch ?? state.syncEpoch
            do {
                try await database.applySyncedCourseState(
                    course: course.id,
                    merged: merged,
                    sentUpdatedAtByID: sentUpdatedAtByID,
                    clearedDirtyIDs: clearedDirty,
                    newRev: newRev,
                    newEpoch: newEpoch,
                    reset: isReset
                )
            } catch {
                return .failed(course: course.id, message: error.localizedDescription, code: "db_write")
            }
            return .synced(
                course: course.id,
                rev: newRev,
                recordCount: merged.records.count,
                pushedCount: pushedCount,
                pulledCount: remote.records.count
            )
        } else {
            do {
                try await database.markSyncCursor(
                    course: course.id,
                    clearedDirtyIDs: clearedDirty,
                    sentUpdatedAtByID: sentUpdatedAtByID,
                    newRev: newRev,
                    newEpoch: reply.epoch
                )
            } catch {
                return .failed(course: course.id, message: error.localizedDescription, code: "db_write")
            }
            return .synced(
                course: course.id,
                rev: newRev,
                recordCount: state.memory.records.count,
                pushedCount: pushedCount,
                pulledCount: 0
            )
        }
    }

    public func syncAllCourses(
        _ courses: [CourseIndexEntry],
        passphrase: String,
        database: StudyDatabase
    ) async -> FullSyncReport {
        var results: [CourseSyncResult] = []
        await withTaskGroup(of: CourseSyncResult.self) { group in
            for course in courses {
                group.addTask {
                    await self.syncCourse(course, passphrase: passphrase, database: database)
                }
            }
            for await item in group {
                results.append(item)
            }
        }
        let ordered = courses.compactMap { entry in
            results.first {
                switch $0 {
                case .synced(let c, _, _, _, _), .failed(let c, _, _): return c == entry.id
                }
            }
        }
        return FullSyncReport(results: ordered, completedAt: Date())
    }
}

private struct SyncFailure: Error {
    let message: String
    let code: String?
}
