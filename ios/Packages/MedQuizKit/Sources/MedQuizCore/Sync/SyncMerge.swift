import Foundation

/// Deterministic Swift port of `sync-merge.js` ensuring identical convergence
/// across Web/D1 and native iOS clients.
public enum SyncMerge {
    public static let maxTagsPerQuestion = 10
    public static let maxTagLength = 24

    public static let globalPrefKeys: [String] = [
        "theme",
        "fontSize",
        "autoNext",
        "autoNextDelayMs",
        "shuffleQuestions",
        "shuffleOptions",
        "keyboardShortcuts",
    ]

    private static let objectPrototypeKeys: Set<String> = [
        "constructor", "__defineGetter__", "__defineSetter__",
        "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
        "isPrototypeOf", "propertyIsEnumerable", "toString",
        "valueOf", "__proto__", "toLocaleString",
    ]

    public static func tsOf(_ obj: [String: JSONValue]?) -> Double {
        guard let obj else { return 0 }
        if let updated = obj["updatedAt"]?.doubleValue, updated != 0 {
            return updated
        }
        if let reviewed = obj["lastReviewedAt"]?.doubleValue, reviewed != 0 {
            return reviewed
        }
        return 0
    }

    public static func normalizeTagName(_ raw: String?) -> String {
        guard let raw else { return "" }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        let collapsed = trimmed
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let clipped = String(collapsed.prefix(maxTagLength))
        if clipped.isEmpty || objectPrototypeKeys.contains(clipped) {
            return ""
        }
        return clipped
    }

    public static func extractTagMeta(_ rec: [String: JSONValue]?) -> [String: TagMetaEntry] {
        guard let rec else { return [:] }
        var out: [String: TagMetaEntry] = [:]
        let fallbackTs = tsOf(rec)

        if let rawMeta = rec["tagMeta"]?.objectValue {
            for (rawKey, val) in rawMeta {
                let tag = normalizeTagName(rawKey)
                guard !tag.isEmpty, let entry = val.objectValue else { continue }
                let ts = entry["ts"]?.doubleValue ?? 0
                let active = entry["active"]?.boolValue ?? false
                if let prev = out[tag] {
                    if ts > prev.ts || (ts == prev.ts && active && !prev.active) {
                        out[tag] = TagMetaEntry(active: active, ts: ts)
                    }
                } else {
                    out[tag] = TagMetaEntry(active: active, ts: ts)
                }
            }
        }

        if let rawTags = rec["tags"]?.arrayValue {
            for item in rawTags {
                let tag = normalizeTagName(item.stringValue)
                guard !tag.isEmpty, out[tag] == nil else { continue }
                out[tag] = TagMetaEntry(active: true, ts: fallbackTs)
            }
        }
        return out
    }

    public struct TagMergeResult: Sendable, Equatable {
        public let tags: [String]?
        public let tagMeta: [String: TagMetaEntry]?
        public let maxTs: Double
    }

    public static func mergeTagMeta(_ a: [String: JSONValue]?, _ b: [String: JSONValue]?) -> TagMergeResult {
        let ma = extractTagMeta(a)
        let mb = extractTagMeta(b)
        let keys = Set(ma.keys).union(mb.keys)
        guard !keys.isEmpty else {
            return TagMergeResult(tags: nil, tagMeta: nil, maxTs: 0)
        }

        var mergedMeta: [String: TagMetaEntry] = [:]
        var maxTs: Double = 0
        for tag in keys.sorted() {
            let ea = ma[tag]
            let eb = mb[tag]
            let chosen: TagMetaEntry
            if let ea, let eb {
                if eb.ts > ea.ts {
                    chosen = eb
                } else if ea.ts > eb.ts {
                    chosen = ea
                } else {
                    chosen = TagMetaEntry(active: ea.active || eb.active, ts: ea.ts)
                }
            } else {
                chosen = ea ?? eb!
            }
            mergedMeta[tag] = chosen
            if chosen.ts > maxTs {
                maxTs = chosen.ts
            }
        }

        var activeEntries = mergedMeta.filter { $0.value.active }
        if activeEntries.count > maxTagsPerQuestion {
            let sortedActive = activeEntries.sorted { lhs, rhs in
                if lhs.value.ts != rhs.value.ts {
                    return lhs.value.ts > rhs.value.ts
                }
                return lhs.key < rhs.key
            }
            let keep = Set(sortedActive.prefix(maxTagsPerQuestion).map(\.key))
            for (key, value) in activeEntries where !keep.contains(key) {
                mergedMeta[key] = TagMetaEntry(active: false, ts: value.ts)
            }
            activeEntries = mergedMeta.filter { $0.value.active }
        }

        let tags = activeEntries.keys.sorted()
        return TagMergeResult(tags: tags, tagMeta: mergedMeta, maxTs: maxTs)
    }

    public static func mergeRecord(_ a: [String: JSONValue]?, _ b: [String: JSONValue]?) -> [String: JSONValue] {
        guard let a else { return b ?? [:] }
        guard let b else { return a }

        let ta = tsOf(a)
        let tb = tsOf(b)
        let newer = tb >= ta ? b : a
        let older = tb >= ta ? a : b

        var merged = older
        for (key, val) in newer {
            merged[key] = val
        }

        let newerNote = newer["note"]?.stringValue ?? ""
        let olderNote = older["note"]?.stringValue ?? ""
        let newerHasUpdated = (newer["updatedAt"]?.doubleValue ?? 0) != 0
        let sameUpdated = older["updatedAt"] == newer["updatedAt"]
        if newerNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           !olderNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           (!newerHasUpdated || sameUpdated || tb == ta) {
            merged["note"] = .string(olderNote)
        }

        let tagMerged = mergeTagMeta(a, b)
        if let meta = tagMerged.tagMeta, let tags = tagMerged.tags {
            merged["tags"] = .array(tags.map(JSONValue.string))
            merged["tagMeta"] = .object(meta.mapValues {
                .object(["active": .bool($0.active), "ts": .number($0.ts)])
            })
        }

        let attempts = max(a["attempts"]?.doubleValue ?? 0, b["attempts"]?.doubleValue ?? 0)
        let wrongCount = max(a["wrongCount"]?.doubleValue ?? 0, b["wrongCount"]?.doubleValue ?? 0)
        merged["attempts"] = .number(attempts)
        merged["wrongCount"] = .number(wrongCount)
        merged["updatedAt"] = .number(max(ta, tb, tagMerged.maxTs))
        return merged
    }

    public static func mergeRecords(
        _ existing: [String: JSONValue],
        _ incoming: [String: JSONValue]
    ) -> [String: JSONValue] {
        var merged: [String: JSONValue] = [:]
        for id in Set(existing.keys).union(incoming.keys) {
            let a = existing[id]?.objectValue
            let b = incoming[id]?.objectValue
            merged[id] = .object(mergeRecord(a, b))
        }
        return merged
    }

    public static func mergeExamHistory(
        _ existing: [ExamHistoryEntry],
        _ incoming: [ExamHistoryEntry],
        limit: Int = 20
    ) -> [ExamHistoryEntry] {
        var examMap: [Double: ExamHistoryEntry] = [:]
        for item in existing + incoming {
            guard item.date != 0 else { continue }
            if let prev = examMap[item.date] {
                if item.pendingSelfGrade <= prev.pendingSelfGrade {
                    var combined = prev.fields
                    for (k, v) in item.fields { combined[k] = v }
                    examMap[item.date] = ExamHistoryEntry(fields: combined)
                } else {
                    var combined = item.fields
                    for (k, v) in prev.fields { combined[k] = v }
                    examMap[item.date] = ExamHistoryEntry(fields: combined)
                }
            } else {
                examMap[item.date] = item
            }
        }
        return examMap.values
            .sorted { $0.date > $1.date }
            .prefix(limit)
            .map { $0 }
    }

    public static func mergeMemories(
        _ existing: MemorySnapshot,
        _ incoming: MemorySnapshot,
        minUpdatedAt: Double = 0
    ) -> MemorySnapshot {
        let existingGlobalTs = existing.globalPrefsUpdatedAt ?? existing.prefsUpdatedAt
        let incomingGlobalTs = incoming.globalPrefsUpdatedAt ?? incoming.prefsUpdatedAt
        let existingCourseTs = existing.coursePrefsUpdatedAt ?? existing.prefsUpdatedAt
        let incomingCourseTs = incoming.coursePrefsUpdatedAt ?? incoming.prefsUpdatedAt

        let useIncomingGlobal = incomingGlobalTs > existingGlobalTs
        let useIncomingCourse = incomingCourseTs > existingCourseTs
        let useIncomingSession = incoming.sessionUpdatedAt > existing.sessionUpdatedAt

        var mergedPrefs = useIncomingCourse ? incoming.prefs : existing.prefs
        let globalBase = useIncomingGlobal ? incoming.prefs : existing.prefs
        if useIncomingGlobal != useIncomingCourse {
            for key in globalPrefKeys {
                if let val = globalBase[key] {
                    mergedPrefs[key] = val
                } else {
                    mergedPrefs.removeValue(forKey: key)
                }
            }
        }

        let mergedGlobalTs = max(existingGlobalTs, incomingGlobalTs)
        let mergedCourseTs = max(existingCourseTs, incomingCourseTs)
        let mergedPrefsTs = max(existing.prefsUpdatedAt, incoming.prefsUpdatedAt, mergedGlobalTs, mergedCourseTs)

        return MemorySnapshot(
            version: 1,
            updatedAt: max(minUpdatedAt, existing.updatedAt, incoming.updatedAt),
            prefsUpdatedAt: mergedPrefsTs,
            globalPrefsUpdatedAt: mergedGlobalTs,
            coursePrefsUpdatedAt: mergedCourseTs,
            sessionUpdatedAt: max(existing.sessionUpdatedAt, incoming.sessionUpdatedAt),
            records: mergeRecords(existing.records, incoming.records),
            prefs: mergedPrefs,
            lastSession: useIncomingSession ? incoming.lastSession : existing.lastSession,
            examHistory: mergeExamHistory(existing.examHistory, incoming.examHistory)
        )
    }
}
