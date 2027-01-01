#!/usr/bin/env node
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");
export const DEFAULT_OUT_DIR = path.join(DEFAULT_ROOT_DIR, "ios", "GeneratedBundle", "ContentBundle");

export const COURSE_DEFS = [
  {
    id: "biochem",
    name: "生化与分子生物学",
    shortName: "生化",
    bilingual: true,
    syncEndpoint: "/api/sync",
    syncNamespace: "sync",
    dataPrefix: "",
  },
  {
    id: "histology",
    name: "组织学与胚胎学",
    shortName: "组胚",
    bilingual: true,
    syncEndpoint: "/histology/api/sync",
    syncNamespace: "histology",
    dataPrefix: "histology",
  },
  {
    id: "immunology",
    name: "医学免疫学",
    shortName: "免疫",
    bilingual: false,
    syncEndpoint: "/immunology/api/sync",
    syncNamespace: "immunology",
    dataPrefix: "immunology",
  },
  {
    id: "anatomy",
    name: "人体解剖学",
    shortName: "解剖",
    bilingual: true,
    syncEndpoint: "/anatomy/api/sync",
    syncNamespace: "anatomy",
    dataPrefix: "anatomy",
  },
  {
    id: "mayuan",
    name: "马克思主义基本原理",
    shortName: "马原",
    bilingual: false,
    syncEndpoint: "/mayuan/api/sync",
    syncNamespace: "mayuan",
    dataPrefix: "mayuan",
  },
];

function computeHashes(buf) {
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const header = Buffer.from(`blob ${buf.byteLength}\0`, "utf8");
  const gitBlobSha = createHash("sha1").update(header).update(buf).digest("hex");
  return { sha256, gitBlobSha, bytes: buf.byteLength };
}

function getGitCommit(rootDir) {
  try {
    return execSync("git rev-parse HEAD", {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}

function toPosix(...parts) {
  return parts.filter(Boolean).join("/").replace(/\/+/g, "/");
}

function writeAndRecord(outDir, relPosix, buf, filesMap) {
  const dest = path.join(outDir, ...relPosix.split("/"));
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, buf);
  filesMap[relPosix] = computeHashes(buf);
}

function safeResolveAsset(rootDir, dataPrefix, rawImgPath) {
  if (typeof rawImgPath !== "string" || !rawImgPath.trim()) return null;
  const cleaned = rawImgPath.trim().replace(/^\/+/, "");
  if (cleaned.includes("..") || cleaned.includes("\\")) return null;
  const candidateRel = dataPrefix && !cleaned.startsWith(`${dataPrefix}/`)
    ? toPosix(dataPrefix, cleaned)
    : cleaned;
  const directRel = cleaned;
  for (const rel of [candidateRel, directRel]) {
    const abs = path.join(rootDir, ...rel.split("/"));
    if (existsSync(abs) && lstatSync(abs).isFile()) {
      return rel;
    }
  }
  return null;
}

export function syncIosBundle({ rootDir = DEFAULT_ROOT_DIR, outDir = DEFAULT_OUT_DIR } = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedOut = path.resolve(outDir);

  if (resolvedOut === resolvedRoot) {
    throw new Error("Refusing to write ContentBundle directly into repository root");
  }
  if (resolvedRoot.startsWith(`${resolvedOut}${path.sep}`)) {
    throw new Error("Refusing to overwrite an ancestor directory of repository root");
  }

  if (existsSync(resolvedOut)) {
    rmSync(resolvedOut, { recursive: true, force: true });
  }
  mkdirSync(resolvedOut, { recursive: true });

  const filesMap = {};
  const courses = [];
  const referencedAssets = new Set();
  let totalQuestionsAll = 0;

  for (const def of COURSE_DEFS) {
    const manifestRel = toPosix(def.dataPrefix, "data/manifest.json");
    const shardsDirRel = toPosix(def.dataPrefix, "data/shards");
    const manifestAbs = path.join(resolvedRoot, ...manifestRel.split("/"));
    const shardsDirAbs = path.join(resolvedRoot, ...shardsDirRel.split("/"));

    if (!existsSync(manifestAbs)) {
      throw new Error(`Missing course manifest: ${manifestRel}`);
    }
    if (!existsSync(shardsDirAbs) || !lstatSync(shardsDirAbs).isDirectory()) {
      throw new Error(`Missing course shards directory: ${shardsDirRel}`);
    }

    const manifestBuf = readFileSync(manifestAbs);
    const manifest = JSON.parse(manifestBuf.toString("utf8"));
    if (!manifest || !Array.isArray(manifest.chapters) || !manifest.meta) {
      throw new Error(`Invalid manifest structure: ${manifestRel}`);
    }

    writeAndRecord(resolvedOut, manifestRel, manifestBuf, filesMap);

    const shardFiles = readdirSync(shardsDirAbs)
      .filter(name => name.endsWith(".json") && !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b));

    if (shardFiles.length === 0) {
      throw new Error(`No shards found in ${shardsDirRel}`);
    }

    let courseQuestions = 0;
    for (const fileName of shardFiles) {
      const shardRel = toPosix(shardsDirRel, fileName);
      const shardBuf = readFileSync(path.join(shardsDirAbs, fileName));
      const questions = JSON.parse(shardBuf.toString("utf8"));
      if (!Array.isArray(questions)) {
        throw new Error(`Shard is not a JSON array: ${shardRel}`);
      }
      courseQuestions += questions.length;
      for (const q of questions) {
        if (q && Array.isArray(q.images)) {
          for (const img of q.images) {
            const resolvedAsset = safeResolveAsset(resolvedRoot, def.dataPrefix, img);
            if (!resolvedAsset) {
              throw new Error(`Missing referenced question image '${img}' in ${shardRel}`);
            }
            referencedAssets.add(resolvedAsset);
          }
        }
      }
      writeAndRecord(resolvedOut, shardRel, shardBuf, filesMap);
    }

    const shardPatternRel = toPosix(def.dataPrefix, manifest.shardPattern || "data/shards/ch{num}.json");
    totalQuestionsAll += courseQuestions;
    courses.push({
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      bilingual: def.bilingual,
      syncEndpoint: def.syncEndpoint,
      syncNamespace: def.syncNamespace,
      manifestPath: manifestRel,
      shardPattern: shardPatternRel,
      chapterCount: manifest.chapters.length,
      totalQuestions: courseQuestions,
    });
  }

  // Vocab manifest + shards
  const vocabManifestRel = "vocab/data/manifest.json";
  const vocabShardsDirRel = "vocab/data/shards";
  const vocabManifestAbs = path.join(resolvedRoot, ...vocabManifestRel.split("/"));
  const vocabShardsDirAbs = path.join(resolvedRoot, ...vocabShardsDirRel.split("/"));
  if (!existsSync(vocabManifestAbs)) {
    throw new Error(`Missing vocab manifest: ${vocabManifestRel}`);
  }
  const vocabManifestBuf = readFileSync(vocabManifestAbs);
  const vocabManifest = JSON.parse(vocabManifestBuf.toString("utf8"));
  writeAndRecord(resolvedOut, vocabManifestRel, vocabManifestBuf, filesMap);

  const vocabShardFiles = readdirSync(vocabShardsDirAbs)
    .filter(name => name.endsWith(".json") && !name.startsWith("."))
    .sort((a, b) => a.localeCompare(b));
  let vocabEntryCount = 0;
  for (const fileName of vocabShardFiles) {
    const shardRel = toPosix(vocabShardsDirRel, fileName);
    const shardBuf = readFileSync(path.join(vocabShardsDirAbs, fileName));
    const entries = JSON.parse(shardBuf.toString("utf8"));
    if (!Array.isArray(entries)) {
      throw new Error(`Vocab shard is not a JSON array: ${shardRel}`);
    }
    vocabEntryCount += entries.length;
    writeAndRecord(resolvedOut, shardRel, shardBuf, filesMap);
  }

  // Copy referenced question assets
  for (const assetRel of [...referencedAssets].sort()) {
    const assetAbs = path.join(resolvedRoot, ...assetRel.split("/"));
    const assetBuf = readFileSync(assetAbs);
    writeAndRecord(resolvedOut, assetRel, assetBuf, filesMap);
  }

  // Deterministic contentHash over sorted relPath + "\0" + sha256
  const sortedPaths = Object.keys(filesMap).sort();
  const contentHasher = createHash("sha256");
  const sortedFiles = {};
  for (const rel of sortedPaths) {
    sortedFiles[rel] = filesMap[rel];
    contentHasher.update(`${rel}\0${filesMap[rel].sha256}\n`);
  }
  const contentHash = contentHasher.digest("hex");

  const index = {
    schemaVersion: 1,
    gitCommit: getGitCommit(resolvedRoot),
    generatedAt: new Date().toISOString(),
    contentHash,
    source: {
      owner: "Wintlin776",
      repo: "biochem-quiz",
      branch: "main",
      githubApiBaseURL: "https://api.github.com",
      githubRawBaseURL: "https://raw.githubusercontent.com/Wintlin776/biochem-quiz/main",
      pagesMirrorBaseURL: "https://biochem-quiz-alo.pages.dev",
    },
    courses,
    vocab: {
      manifestPath: vocabManifestRel,
      shardPattern: toPosix("vocab", vocabManifest.shardPattern || "data/shards/{subject}.json"),
      entryCount: Number(vocabManifest.entryCount || vocabEntryCount),
    },
    files: sortedFiles,
  };

  writeFileSync(
    path.join(resolvedOut, "content-index.json"),
    JSON.stringify(index, null, 2) + "\n",
    "utf8",
  );

  return {
    outDir: resolvedOut,
    fileCount: sortedPaths.length,
    totalQuestions: totalQuestionsAll,
    vocabEntryCount: index.vocab.entryCount,
    assetCount: referencedAssets.size,
    contentHash,
  };
}

function parseArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let rootDir = DEFAULT_ROOT_DIR;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === "--root" && argv[i + 1]) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return { rootDir, outDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const res = syncIosBundle(args);
    console.log(
      `OK: synced ${res.fileCount} files (${res.totalQuestions} questions, ${res.vocabEntryCount} vocab entries, ${res.assetCount} assets) -> ${res.outDir} [${res.contentHash.slice(0, 12)}]`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
