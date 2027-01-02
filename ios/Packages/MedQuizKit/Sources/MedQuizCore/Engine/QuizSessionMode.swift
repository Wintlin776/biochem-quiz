import Foundation

public enum QuizSessionMode: String, CaseIterable, Codable, Sendable, Identifiable {
    case practice
    case study

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .practice: "做题模式"
        case .study: "背题模式"
        }
    }

    public var shortLabel: String {
        switch self {
        case .practice: "做题"
        case .study: "背题"
        }
    }
}

public struct QuizSessionState: Sendable, Equatable {
    public var mode: QuizSessionMode
    public var submittedChoices: [String: String]
    public var multiSelections: [String: Set<String>]
    public var revealedSubjectiveIDs: Set<String>
    public var subjectiveOutcomes: [String: SRSOutcome]

    public init(
        mode: QuizSessionMode = .practice,
        submittedChoices: [String: String] = [:],
        multiSelections: [String: Set<String>] = [:],
        revealedSubjectiveIDs: Set<String> = [],
        subjectiveOutcomes: [String: SRSOutcome] = [:]
    ) {
        self.mode = mode
        self.submittedChoices = submittedChoices
        self.multiSelections = multiSelections
        self.revealedSubjectiveIDs = revealedSubjectiveIDs
        self.subjectiveOutcomes = subjectiveOutcomes
    }

    public func isAnsweredInSession(_ question: Question) -> Bool {
        switch QuizEngine.kind(for: question) {
        case .singleChoice, .multiChoice:
            submittedChoices[question.id] != nil
        case .subjective:
            subjectiveOutcomes[question.id] != nil
        }
    }

    public func isRevealed(_ question: Question) -> Bool {
        if mode == .study {
            return true
        }
        switch QuizEngine.kind(for: question) {
        case .singleChoice, .multiChoice:
            return submittedChoices[question.id] != nil
        case .subjective:
            return revealedSubjectiveIDs.contains(question.id) || subjectiveOutcomes[question.id] != nil
        }
    }

    public func canInteractWithOptions(_ question: Question) -> Bool {
        guard mode == .practice else { return false }
        switch QuizEngine.kind(for: question) {
        case .singleChoice, .multiChoice:
            return submittedChoices[question.id] == nil
        case .subjective:
            return false
        }
    }

    public func displayedChoiceString(for question: Question) -> String {
        guard mode == .practice else { return "" }
        return submittedChoices[question.id] ?? ""
    }

    public func activeSubjectiveGradeStatus(for question: Question, record: StudyRecord) -> String? {
        if let outcome = subjectiveOutcomes[question.id] {
            return outcome.rawValue
        }
        if mode == .study && record.status != "unseen" {
            return record.status
        }
        return nil
    }

    public func canRedoInSession(_ question: Question) -> Bool {
        guard mode == .practice else { return false }
        switch QuizEngine.kind(for: question) {
        case .singleChoice, .multiChoice:
            return submittedChoices[question.id] != nil
        case .subjective:
            return revealedSubjectiveIDs.contains(question.id) || subjectiveOutcomes[question.id] != nil
        }
    }

    public mutating func recordObjectiveSubmission(choice: String, for questionID: String) {
        submittedChoices[questionID] = choice
        multiSelections.removeValue(forKey: questionID)
    }

    @discardableResult
    public mutating func toggleMultiSelection(_ key: String, for question: Question) -> Bool {
        guard canInteractWithOptions(question) else { return false }
        var set = multiSelections[question.id] ?? []
        if set.contains(key) {
            set.remove(key)
        } else {
            set.insert(key)
        }
        multiSelections[question.id] = set
        return true
    }

    public mutating func revealSubjective(for questionID: String) {
        revealedSubjectiveIDs.insert(questionID)
    }

    public mutating func recordSubjectiveOutcome(_ outcome: SRSOutcome, for questionID: String) {
        revealedSubjectiveIDs.insert(questionID)
        subjectiveOutcomes[questionID] = outcome
    }

    public mutating func clearSessionState(for questionID: String) {
        submittedChoices.removeValue(forKey: questionID)
        multiSelections.removeValue(forKey: questionID)
        revealedSubjectiveIDs.remove(questionID)
        subjectiveOutcomes.removeValue(forKey: questionID)
    }
}
