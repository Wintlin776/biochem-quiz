import Foundation

public struct TagMetaEntry: Codable, Sendable, Equatable {
    public var active: Bool
    public var ts: Double

    public init(active: Bool, ts: Double) {
        self.active = active
        self.ts = ts
    }
}

/// Mirrors `createDefaultRec()` in `app.js` with lossless `extraFields` preservation
/// so iOS never strips future fields created by the Web client.
public struct StudyRecord: Sendable, Equatable, Codable {
    public var status: String
    public var userChoice: JSONValue?
    public var attempts: Int
    public var wrongCount: Int
    public var correctStreak: Int
    public var intervalDays: Double
    public var lastReviewedAt: Double
    public var updatedAt: Double
    public var nextReviewAt: Double
    public var bookmarked: Bool
    public var note: String
    public var wrongResolved: Bool
    public var outOfScope: Bool
    public var poop: Bool
    public var examCompressed: Bool?
    public var tags: [String]
    public var tagMeta: [String: TagMetaEntry]
    public var extraFields: [String: JSONValue]

    public init(
        status: String = "unseen",
        userChoice: JSONValue? = nil,
        attempts: Int = 0,
        wrongCount: Int = 0,
        correctStreak: Int = 0,
        intervalDays: Double = 0,
        lastReviewedAt: Double = 0,
        updatedAt: Double = 0,
        nextReviewAt: Double = 0,
        bookmarked: Bool = false,
        note: String = "",
        wrongResolved: Bool = false,
        outOfScope: Bool = false,
        poop: Bool = false,
        examCompressed: Bool? = nil,
        tags: [String] = [],
        tagMeta: [String: TagMetaEntry] = [:],
        extraFields: [String: JSONValue] = [:]
    ) {
        self.status = status
        self.userChoice = userChoice
        self.attempts = attempts
        self.wrongCount = wrongCount
        self.correctStreak = correctStreak
        self.intervalDays = intervalDays
        self.lastReviewedAt = lastReviewedAt
        self.updatedAt = updatedAt
        self.nextReviewAt = nextReviewAt
        self.bookmarked = bookmarked
        self.note = note
        self.wrongResolved = wrongResolved
        self.outOfScope = outOfScope
        self.poop = poop
        self.examCompressed = examCompressed
        self.tags = tags
        self.tagMeta = tagMeta
        self.extraFields = extraFields
    }

    private static let knownKeys: Set<String> = [
        "status", "userChoice", "attempts", "wrongCount", "correctStreak",
        "intervalDays", "lastReviewedAt", "updatedAt", "nextReviewAt",
        "bookmarked", "note", "wrongResolved", "outOfScope", "poop",
        "examCompressed", "tags", "tagMeta",
    ]

    public init(from decoder: Decoder) throws {
        let obj = try JSONValue(from: decoder).objectValue ?? [:]
        self.init(dictionary: obj)
    }

    public init(dictionary obj: [String: JSONValue]) {
        self.status = obj["status"]?.stringValue ?? "unseen"
        self.userChoice = obj["userChoice"]
        self.attempts = obj["attempts"]?.intValue ?? 0
        self.wrongCount = obj["wrongCount"]?.intValue ?? 0
        self.correctStreak = obj["correctStreak"]?.intValue ?? 0
        self.intervalDays = obj["intervalDays"]?.doubleValue ?? 0
        self.lastReviewedAt = obj["lastReviewedAt"]?.doubleValue ?? 0
        self.updatedAt = obj["updatedAt"]?.doubleValue ?? 0
        self.nextReviewAt = obj["nextReviewAt"]?.doubleValue ?? 0
        self.bookmarked = obj["bookmarked"]?.boolValue ?? false
        self.note = obj["note"]?.stringValue ?? ""
        self.wrongResolved = obj["wrongResolved"]?.boolValue ?? false
        self.outOfScope = obj["outOfScope"]?.boolValue ?? false
        self.poop = obj["poop"]?.boolValue ?? false
        self.examCompressed = obj["examCompressed"]?.boolValue
        self.tags = obj["tags"]?.arrayValue?.compactMap(\.stringValue) ?? []
        var parsedMeta: [String: TagMetaEntry] = [:]
        if let rawMeta = obj["tagMeta"]?.objectValue {
            for (key, value) in rawMeta {
                guard let entry = value.objectValue else { continue }
                parsedMeta[key] = TagMetaEntry(
                    active: entry["active"]?.boolValue ?? false,
                    ts: entry["ts"]?.doubleValue ?? 0
                )
            }
        }
        self.tagMeta = parsedMeta
        self.extraFields = obj.filter { !Self.knownKeys.contains($0.key) }
    }

    public func toDictionary() -> [String: JSONValue] {
        var dict = extraFields
        dict["status"] = .string(status)
        if let userChoice {
            dict["userChoice"] = userChoice
        }
        dict["attempts"] = .number(Double(attempts))
        dict["wrongCount"] = .number(Double(wrongCount))
        dict["correctStreak"] = .number(Double(correctStreak))
        dict["intervalDays"] = .number(intervalDays)
        dict["lastReviewedAt"] = .number(lastReviewedAt)
        dict["updatedAt"] = .number(updatedAt)
        dict["nextReviewAt"] = .number(nextReviewAt)
        dict["bookmarked"] = .bool(bookmarked)
        dict["note"] = .string(note)
        dict["wrongResolved"] = .bool(wrongResolved)
        dict["outOfScope"] = .bool(outOfScope)
        dict["poop"] = .bool(poop)
        if let examCompressed {
            dict["examCompressed"] = .bool(examCompressed)
        }
        dict["tags"] = .array(tags.map(JSONValue.string))
        dict["tagMeta"] = .object(tagMeta.mapValues {
            .object(["active": .bool($0.active), "ts": .number($0.ts)])
        })
        return dict
    }

    public func encode(to encoder: Encoder) throws {
        try JSONValue.object(toDictionary()).encode(to: encoder)
    }
}

public struct ExamHistoryEntry: Sendable, Equatable, Codable {
    public var fields: [String: JSONValue]

    public var date: Double { fields["date"]?.doubleValue ?? 0 }
    public var pendingSelfGrade: Double { fields["pendingSelfGrade"]?.doubleValue ?? 0 }

    public init(fields: [String: JSONValue]) {
        self.fields = fields
    }

    public init(from decoder: Decoder) throws {
        let obj = try JSONValue(from: decoder).objectValue ?? [:]
        self.fields = obj
    }

    public func encode(to encoder: Encoder) throws {
        try JSONValue.object(fields).encode(to: encoder)
    }
}

public struct MemorySnapshot: Sendable, Equatable, Codable {
    public var version: Int
    public var updatedAt: Double
    public var prefsUpdatedAt: Double
    public var globalPrefsUpdatedAt: Double?
    public var coursePrefsUpdatedAt: Double?
    public var sessionUpdatedAt: Double
    public var records: [String: JSONValue]
    public var prefs: [String: JSONValue]
    public var lastSession: [String: JSONValue]
    public var examHistory: [ExamHistoryEntry]

    public init(
        version: Int = 1,
        updatedAt: Double = 0,
        prefsUpdatedAt: Double = 0,
        globalPrefsUpdatedAt: Double? = nil,
        coursePrefsUpdatedAt: Double? = nil,
        sessionUpdatedAt: Double = 0,
        records: [String: JSONValue] = [:],
        prefs: [String: JSONValue] = [:],
        lastSession: [String: JSONValue] = [:],
        examHistory: [ExamHistoryEntry] = []
    ) {
        self.version = version
        self.updatedAt = updatedAt
        self.prefsUpdatedAt = prefsUpdatedAt
        self.globalPrefsUpdatedAt = globalPrefsUpdatedAt
        self.coursePrefsUpdatedAt = coursePrefsUpdatedAt
        self.sessionUpdatedAt = sessionUpdatedAt
        self.records = records
        self.prefs = prefs
        self.lastSession = lastSession
        self.examHistory = examHistory
    }
}
