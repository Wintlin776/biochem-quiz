import CryptoKit
import Foundation

public enum UpdateChannelPreference: String, CaseIterable, Sendable, Codable, Identifiable {
    case mirrorFirst
    case githubDirect

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .mirrorFirst:
            return "国内加速镜像优先（Pages）"
        case .githubDirect:
            return "GitHub Raw 直连优先"
        }
    }
}

public enum UpdateCheckResult: Sendable, Equatable {
    case upToDate(version: String, channel: String)
    case updated(changedFilesCount: Int, version: String, channel: String)
    case failed(String)
}

public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionHTTPTransport: HTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        return (data, http)
    }
}

private struct GitHubTreeResponse: Decodable {
    struct Entry: Decodable {
        let path: String
        let type: String
        let sha: String
        let size: Int?
    }

    let sha: String?
    let truncated: Bool?
    let tree: [Entry]
}

private struct PagesVersionResponse: Decodable {
    let version: String
}

/// Checks GitHub (`git/trees`) for changed question-bank shards and assets, downloading only
/// modified blobs, validating every JSON payload, and atomically swapping the active overlay.
/// Falls back to the Cloudflare Pages mirror (`assets/version.json`) if GitHub API is rate-limited
/// or unreachable. Never mutates user study storage.
public actor GitHubContentUpdater {
    public let repository: ContentRepository
    public let overlayRootURL: URL
    private let transport: HTTPTransport
    private let decoder = JSONDecoder()
    private let encoder: JSONEncoder = {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        return enc
    }()

    public init(
        repository: ContentRepository,
        overlayRootURL: URL? = nil,
        transport: HTTPTransport = URLSessionHTTPTransport()
    ) {
        self.repository = repository
        self.overlayRootURL = overlayRootURL
            ?? repository.overlayRootURL
            ?? ContentRepository.defaultOverlayRootURL()
        self.transport = transport
    }

    public static func computeSHA256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func computeGitBlobSHAHex(_ data: Data) -> String {
        var hasher = Insecure.SHA1()
        hasher.update(data: Data("blob \(data.count)\0".utf8))
        hasher.update(data: data)
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    public static func isTrackedContentPath(_ path: String) -> Bool {
        if path == "data/manifest.json" { return true }
        if path.hasPrefix("data/shards/") && path.hasSuffix(".json") { return true }
        for prefix in ["histology", "immunology", "anatomy", "mayuan"] {
            if path == "\(prefix)/data/manifest.json" { return true }
            if path.hasPrefix("\(prefix)/data/shards/") && path.hasSuffix(".json") { return true }
        }
        if path == "vocab/data/manifest.json" { return true }
        if path.hasPrefix("vocab/data/shards/") && path.hasSuffix(".json") { return true }
        if path.hasPrefix("assets/fig") {
            let lower = path.lowercased()
            return lower.hasSuffix(".png") || lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") || lower.hasSuffix(".webp")
        }
        return false
    }

    public func clearOverlay() throws {
        let fm = FileManager.default
        if fm.fileExists(atPath: overlayRootURL.path) {
            try fm.removeItem(at: overlayRootURL)
        }
    }

    public func checkForUpdates(preference: UpdateChannelPreference = .mirrorFirst) async -> UpdateCheckResult {
        do {
            let currentIndex = try repository.loadContentIndex()
            switch await checkViaGitHubTree(currentIndex: currentIndex, preference: preference) {
            case .some(let result):
                return result
            case .none:
                return await checkViaPagesMirror(currentIndex: currentIndex)
            }
        } catch {
            return .failed("无法读取本地题库索引：\(error.localizedDescription)")
        }
    }

    // Returns `nil` when GitHub API is unreachable or rate-limited so caller can fall back to mirror.
    private func checkViaGitHubTree(
        currentIndex: ContentIndex,
        preference: UpdateChannelPreference
    ) async -> UpdateCheckResult? {
        let source = currentIndex.source
        let base = source.githubApiBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: "\(base)/repos/\(source.owner)/\(source.repo)/git/trees/\(source.branch)?recursive=1") else {
            return nil
        }

        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("MedQuiz-iOS/0.1", forHTTPHeaderField: "User-Agent")
        if let etag = currentIndex.lastGitHubTreeETag, !etag.isEmpty {
            request.setValue(etag, forHTTPHeaderField: "If-None-Match")
        }

        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch {
            return nil
        }

        if response.statusCode == 304 {
            return .upToDate(version: String(currentIndex.gitCommit.prefix(7)), channel: "GitHub")
        }
        guard response.statusCode == 200 else {
            // 403 / 429 / 5xx -> fall back to Cloudflare Pages mirror
            return nil
        }

        let treeResponse: GitHubTreeResponse
        do {
            treeResponse = try decoder.decode(GitHubTreeResponse.self, from: data)
        } catch {
            return nil
        }
        if treeResponse.truncated == true {
            return nil
        }

        let remoteBlobs = treeResponse.tree.filter {
            $0.type == "blob" && Self.isTrackedContentPath($0.path)
        }
        let changed = remoteBlobs.filter { blob in
            currentIndex.files[blob.path]?.gitBlobSha != blob.sha
        }

        let newETag = response.value(forHTTPHeaderField: "ETag")
        if changed.isEmpty {
            if let newETag, newETag != currentIndex.lastGitHubTreeETag {
                var updated = currentIndex
                updated.lastGitHubTreeETag = newETag
                try? writeIndexOnly(updated)
            }
            return .upToDate(version: String(currentIndex.gitCommit.prefix(7)), channel: "GitHub")
        }

        var downloaded: [String: Data] = [:]
        downloaded.reserveCapacity(changed.count)
        for blob in changed {
            do {
                let bytes = try await downloadFile(
                    relativePath: blob.path,
                    source: source,
                    preference: preference
                )
                guard Self.computeGitBlobSHAHex(bytes) == blob.sha else {
                    return .failed("文件校验失败（SHA 不匹配）：\(blob.path)")
                }
                try validateDownloadedFile(relativePath: blob.path, data: bytes)
                downloaded[blob.path] = bytes
            } catch {
                return .failed("更新文件失败（\(blob.path)）：\(error.localizedDescription)")
            }
        }

        do {
            var nextIndex = currentIndex
            nextIndex.lastGitHubTreeETag = newETag ?? currentIndex.lastGitHubTreeETag
            let treeShort = treeResponse.sha.map { String($0.prefix(7)) } ?? "github"
            try stageAndSwapOverlay(
                baseIndex: nextIndex,
                newFiles: downloaded,
                nextCommit: treeResponse.sha ?? currentIndex.gitCommit
            )
            return .updated(changedFilesCount: downloaded.count, version: treeShort, channel: "GitHub")
        } catch {
            return .failed("写入本地题库覆盖层失败：\(error.localizedDescription)")
        }
    }

    private func checkViaPagesMirror(currentIndex: ContentIndex) async -> UpdateCheckResult {
        let source = currentIndex.source
        let pagesBase = source.pagesMirrorBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let versionURL = URL(string: "\(pagesBase)/assets/version.json") else {
            return .failed("镜像地址无效")
        }

        var req = URLRequest(url: versionURL)
        req.timeoutInterval = 15
        req.cachePolicy = .reloadIgnoringLocalCacheData

        let versionData: Data
        let versionResponse: HTTPURLResponse
        do {
            (versionData, versionResponse) = try await transport.send(req)
        } catch {
            return .failed("GitHub 与镜像站均暂不可达：\(error.localizedDescription)")
        }
        guard versionResponse.statusCode == 200,
              let remoteVersion = try? decoder.decode(PagesVersionResponse.self, from: versionData) else {
            return .failed("镜像站版本校验失败（HTTP \(versionResponse.statusCode)）")
        }

        if currentIndex.lastPagesVersion == remoteVersion.version {
            return .upToDate(version: String(remoteVersion.version.prefix(8)), channel: "Pages")
        }

        // Reconcile tracked files from the Pages mirror by SHA-256.
        let pathsToCheck = Set(currentIndex.files.keys)
        var changedFiles: [String: Data] = [:]
        var nextFiles = currentIndex.files

        for rel in pathsToCheck.sorted() {
            guard let fileURL = URL(string: "\(pagesBase)/\(rel)") else { continue }
            var fileReq = URLRequest(url: fileURL)
            fileReq.timeoutInterval = 15
            fileReq.cachePolicy = .reloadIgnoringLocalCacheData
            do {
                let (bytes, resp) = try await transport.send(fileReq)
                guard resp.statusCode == 200 else {
                    return .failed("镜像文件拉取失败（HTTP \(resp.statusCode)）：\(rel)")
                }
                let sha256 = Self.computeSHA256Hex(bytes)
                if sha256 != currentIndex.files[rel]?.sha256 {
                    try validateDownloadedFile(relativePath: rel, data: bytes)
                    changedFiles[rel] = bytes
                    nextFiles[rel] = ContentFileDigest(
                        sha256: sha256,
                        gitBlobSha: Self.computeGitBlobSHAHex(bytes),
                        bytes: bytes.count
                    )
                }
            } catch {
                return .failed("镜像校验失败（\(rel)）：\(error.localizedDescription)")
            }
        }

        do {
            var nextIndex = currentIndex
            nextIndex.lastPagesVersion = remoteVersion.version
            nextIndex.files = nextFiles
            if changedFiles.isEmpty {
                try writeIndexOnly(nextIndex)
                return .upToDate(version: String(remoteVersion.version.prefix(8)), channel: "Pages")
            }
            try stageAndSwapOverlay(
                baseIndex: nextIndex,
                newFiles: changedFiles,
                nextCommit: currentIndex.gitCommit
            )
            return .updated(
                changedFilesCount: changedFiles.count,
                version: String(remoteVersion.version.prefix(8)),
                channel: "Pages"
            )
        } catch {
            return .failed("写入镜像覆盖层失败：\(error.localizedDescription)")
        }
    }

    private func downloadFile(
        relativePath: String,
        source: ContentSourceConfig,
        preference: UpdateChannelPreference
    ) async throws -> Data {
        let pagesBase = source.pagesMirrorBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let githubBase = source.githubRawBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let order = preference == .mirrorFirst
            ? [pagesBase, githubBase]
            : [githubBase, pagesBase]

        var lastError: Error = URLError(.cannotConnectToHost)
        for base in order {
            guard let url = URL(string: "\(base)/\(relativePath)") else { continue }
            var req = URLRequest(url: url)
            req.timeoutInterval = 20
            req.cachePolicy = .reloadIgnoringLocalCacheData
            do {
                let (data, response) = try await transport.send(req)
                if response.statusCode == 200 {
                    return data
                }
                lastError = NSError(
                    domain: "GitHubContentUpdater",
                    code: response.statusCode,
                    userInfo: [NSLocalizedDescriptionKey: "HTTP \(response.statusCode)"]
                )
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    private func validateDownloadedFile(relativePath: String, data: Data) throws {
        if relativePath == "vocab/data/manifest.json" {
            _ = try decoder.decode(VocabManifest.self, from: data)
        } else if relativePath.hasPrefix("vocab/data/shards/") {
            _ = try decoder.decode([VocabEntry].self, from: data)
        } else if relativePath.hasSuffix("/data/manifest.json") || relativePath == "data/manifest.json" {
            _ = try decoder.decode(CourseManifest.self, from: data)
        } else if relativePath.hasSuffix(".json") {
            _ = try decoder.decode([Question].self, from: data)
        }
    }

    private func writeIndexOnly(_ index: ContentIndex) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: overlayRootURL, withIntermediateDirectories: true)
        let indexData = try encoder.encode(index)
        let indexURL = overlayRootURL.appendingPathComponent("content-index.json")
        try indexData.write(to: indexURL, options: .atomic)
    }

    private func stageAndSwapOverlay(
        baseIndex: ContentIndex,
        newFiles: [String: Data],
        nextCommit: String
    ) throws {
        let fm = FileManager.default
        let parent = overlayRootURL.deletingLastPathComponent()
        try fm.createDirectory(at: parent, withIntermediateDirectories: true)

        let stagingURL = parent.appendingPathComponent("staging-\(UUID().uuidString)", isDirectory: true)
        let backupURL = parent.appendingPathComponent("backup-\(UUID().uuidString)", isDirectory: true)

        try fm.createDirectory(at: stagingURL, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: stagingURL)
        }

        // Preserve any previously overlaid files that were not replaced in this update.
        if fm.fileExists(atPath: overlayRootURL.path) {
            let enumerator = fm.enumerator(at: overlayRootURL, includingPropertiesForKeys: [.isRegularFileKey])
            while let fileURL = enumerator?.nextObject() as? URL {
                let values = try fileURL.resourceValues(forKeys: [.isRegularFileKey])
                guard values.isRegularFile == true else { continue }
                let rel = fileURL.path.replacingOccurrences(of: overlayRootURL.path + "/", with: "")
                if rel == "content-index.json" || newFiles[rel] != nil { continue }
                let dest = stagingURL.appendingPathComponent(rel)
                try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                try fm.copyItem(at: fileURL, to: dest)
            }
        }

        var filesMap = baseIndex.files
        for (rel, bytes) in newFiles {
            let dest = stagingURL.appendingPathComponent(rel)
            try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
            try bytes.write(to: dest, options: .atomic)
            filesMap[rel] = ContentFileDigest(
                sha256: Self.computeSHA256Hex(bytes),
                gitBlobSha: Self.computeGitBlobSHAHex(bytes),
                bytes: bytes.count
            )
        }

        let hashInput = filesMap.keys.sorted().map { "\($0)\0\(filesMap[$0]!.sha256)\n" }.joined()
        let contentHash = Self.computeSHA256Hex(Data(hashInput.utf8))

        let finalIndex = ContentIndex(
            schemaVersion: baseIndex.schemaVersion,
            gitCommit: nextCommit,
            generatedAt: ISO8601DateFormatter().string(from: Date()),
            contentHash: contentHash,
            source: baseIndex.source,
            courses: baseIndex.courses,
            vocab: baseIndex.vocab,
            files: filesMap,
            lastPagesVersion: baseIndex.lastPagesVersion,
            lastGitHubTreeETag: baseIndex.lastGitHubTreeETag
        )
        let indexData = try encoder.encode(finalIndex)
        try indexData.write(to: stagingURL.appendingPathComponent("content-index.json"), options: .atomic)

        let hadExisting = fm.fileExists(atPath: overlayRootURL.path)
        if hadExisting {
            try fm.moveItem(at: overlayRootURL, to: backupURL)
        }
        do {
            try fm.moveItem(at: stagingURL, to: overlayRootURL)
            if hadExisting {
                try? fm.removeItem(at: backupURL)
            }
        } catch {
            let backupExists = fm.fileExists(atPath: backupURL.path)
            let activeExists = fm.fileExists(atPath: overlayRootURL.path)
            if hadExisting && backupExists && !activeExists {
                try? fm.moveItem(at: backupURL, to: overlayRootURL)
            }
            throw error
        }
    }
}
