#!/usr/bin/env node
import {
  writeFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");

export const ALLOWLISTED_ROOT_FILES = [
  "index.html",
  "biochem.html",
  "admin.html",
  "forum.html",
  "access-gate.js",
  "admin.js",
  "ai-tutor.js",
  "app.js",
  "course-config.js",
  "course-loader.js",
  "portal.css",
  "portal.js",
  "progress-backup.js",
  "notices.js",
  "materials.js",
  "study-export.js",
  "print-sheet.js",
  "shared.css",
  "live-announcer.js",
  "focus-manager.js",
  "styles.css",
  "sync-merge.js",
  "theme.js",
  "utils.js",
  "forum.js",
  "forum.css",
  "forum-page.js",
  "script-loader.js",
  "holiday-gate.js",
  "christmas-skater.js",
  "newyear-effect.js",
  "_headers",
  "_routes.json",
];

export const ALLOWLISTED_DATA_FILES = [
  "data/manifest.json",
  "data/questions.js",
];

export const ALLOWLISTED_COURSE_DIRS = [
  "histology",
  "immunology",
  "mayuan",
  "anatomy",
];

export const ALLOWLISTED_PUBLIC_DIRS = [
  "assets",
  "vendor",
  "data/shards",
  "anatomy",
  "histology",
  "immunology",
  "mayuan",
  "vocab",
];

export const ALLOWLISTED_MICROSCOPY_ASSETS = [
  "histology/microscopy/microscopy.css",
  "histology/microscopy/microscopy.js",
  "histology/microscopy/light.js",
  "histology/microscopy/electron.js",
];

export const ALLOWLISTED_VOCAB_ASSETS = [
  "vocab/vocab.css",
  "vocab/vocab.js",
  "vocab/data/manifest.json",
  "vocab/data/vocab.js",
];

const CLOUDFLARE_CONFIG_FILES = new Set(["_headers", "_routes.json"]);
export const MAX_ROUTES_RULES = 100;

export const EXCLUDED_DIR_NAMES = new Set([
  "raw",
  "draft",
  "shard_in",
  "shard_out",
  "i18n_in",
  "i18n_out",
  "__pycache__",
]);

const BLOCKED_TOP_LEVEL_NAMES = new Set([
  "scripts",
  "functions",
  "node_modules",
  "ios",
]);

const BLOCKED_ROOT_FILENAMES = new Set([
  "agents.md",
  "agent.md",
  "memory.md",
  "readme.md",
  "design.md",
  "product.md",
  "claude.md",
  ".gitignore",
  ".dev.vars",
]);

export const REQUIRED_COURSE_ENTRY_FILES = [
  "anatomy/index.html",
  "histology/index.html",
  "histology/subject.html",
  "histology/microscopy/index.html",
  "histology/microscopy/electron.html",
  "immunology/index.html",
  "mayuan/index.html",
];

export const REQUIRED_TOOL_ENTRY_FILES = [
  "vocab/index.html",
];

function htmlRouteAliases(relPath) {
  if (relPath === "index.html") {
    return ["/", "/index.html"];
  }
  if (relPath.endsWith("/index.html")) {
    const dir = relPath.slice(0, -"/index.html".length);
    return [`/${dir}/`, `/${relPath}`];
  }
  if (relPath.endsWith(".html")) {
    const clean = relPath.slice(0, -".html".length);
    return [`/${clean}`, `/${relPath}`];
  }
  return [`/${relPath}`];
}

export function getExpectedRoutesExclude({
  rootFiles = ALLOWLISTED_ROOT_FILES,
  dataFiles = ALLOWLISTED_DATA_FILES,
  courseDirs = ALLOWLISTED_COURSE_DIRS,
  courseEntryFiles = REQUIRED_COURSE_ENTRY_FILES,
  microscopyAssets = ALLOWLISTED_MICROSCOPY_ASSETS,
  vocabAssets = ALLOWLISTED_VOCAB_ASSETS,
} = {}) {
  const patterns = [
    "/assets/*",
    "/vendor/*",
    "/data/shards/*",
    ...courseDirs.map((course) => `/${course}/data/shards/*`),
    "/vocab/data/shards/*",
  ];

  // Course HTML entry pages intentionally route through functions/_middleware.js
  // so per-course maintenance mode is enforced server-side.
  const htmlEntries = rootFiles.filter(
    (file) => file.endsWith(".html") && file !== "biochem.html",
  );
  for (const rel of htmlEntries) {
    patterns.push(...htmlRouteAliases(rel));
  }

  for (const rel of rootFiles) {
    if (CLOUDFLARE_CONFIG_FILES.has(rel) || rel.endsWith(".html")) continue;
    patterns.push(`/${rel}`);
  }

  for (const rel of dataFiles) {
    patterns.push(`/${rel}`);
  }
  for (const course of courseDirs) {
    for (const rel of dataFiles) {
      patterns.push(`/${course}/${rel}`);
    }
  }

  for (const rel of microscopyAssets) {
    patterns.push(`/${rel}`);
  }

  patterns.push(...htmlRouteAliases("vocab/index.html"));
  for (const rel of vocabAssets) {
    patterns.push(`/${rel}`);
  }

  return [...new Set(patterns)];
}

export function matchesRoutesPattern(pattern, pathname) {
  if (pattern.endsWith("*")) {
    return pathname.startsWith(pattern.slice(0, -1));
  }
  return pathname === pattern;
}

export function validateRoutesConfig(routes, options = {}) {
  const violations = [];
  if (!routes || typeof routes !== "object") {
    return ["_routes.json must be a JSON object"];
  }
  if (routes.version !== 1) {
    violations.push(`_routes.json version must be 1, got ${routes.version}`);
  }
  if (!Array.isArray(routes.include) || !routes.include.includes("/*")) {
    violations.push('_routes.json include must be an array containing "/*"');
  }
  if (!Array.isArray(routes.exclude)) {
    violations.push("_routes.json exclude must be an array");
    return violations;
  }

  const totalRules =
    (Array.isArray(routes.include) ? routes.include.length : 0) +
    routes.exclude.length;
  if (totalRules > MAX_ROUTES_RULES) {
    violations.push(
      `_routes.json exceeds Cloudflare Pages ${MAX_ROUTES_RULES}-rule limit: ${totalRules}`,
    );
  }

  const seen = new Set();
  const courseDirs = options.courseDirs ?? ALLOWLISTED_COURSE_DIRS;
  const blockedWildcards = new Set([
    "/data/*",
    ...courseDirs.map((course) => `/${course}/*`),
  ]);

  for (const pattern of routes.exclude) {
    if (typeof pattern !== "string" || !pattern.startsWith("/")) {
      violations.push(`_routes.json exclude pattern must start with /: ${pattern}`);
      continue;
    }
    if (seen.has(pattern)) {
      violations.push(`Duplicate _routes.json exclude pattern: ${pattern}`);
    }
    seen.add(pattern);

    if (
      pattern.startsWith("/scripts") ||
      pattern.startsWith("/functions") ||
      pattern.startsWith("/data/raw") ||
      pattern.includes("/data/raw")
    ) {
      violations.push(`_routes.json must not exclude internal path: ${pattern}`);
    }
    if (blockedWildcards.has(pattern)) {
      violations.push(
        `_routes.json must not exclude wildcard parent prefix: ${pattern}`,
      );
    }
    if (pattern.includes("/api/")) {
      violations.push(`_routes.json must not exclude API route: ${pattern}`);
    }
  }

  const expectedExclude = getExpectedRoutesExclude(options);
  const expectedSet = new Set(expectedExclude);

  for (const expected of expectedExclude) {
    if (!seen.has(expected)) {
      violations.push(
        `_routes.json is missing allowlisted static exclusion: ${expected}`,
      );
    }
  }
  for (const actual of seen) {
    if (!expectedSet.has(actual)) {
      violations.push(
        `_routes.json has unexpected exclusion not in build allowlist: ${actual}`,
      );
    }
  }

  return violations;
}

function expectedRootScriptSrc(relPath, scriptName) {
  const depth = relPath.split("/").length - 1;
  return `${"../".repeat(depth)}${scriptName}`;
}

function hasScriptTag(html, expectedSrc) {
  const escaped = expectedSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `<script\\b[^>]*\\bsrc=["']${escaped}(?:\\?[^"']*)?["'][^>]*>`,
    "i",
  );
  return pattern.test(html);
}

const COURSE_HTML_FILES = new Set([
  "biochem.html",
  "anatomy/index.html",
  "histology/index.html",
  "immunology/index.html",
  "mayuan/index.html",
]);

function isExcludedFileName(name) {
  const lower = name.toLowerCase();
  if (name.startsWith(".")) return true;
  if (lower.endsWith(".pyc") || lower.endsWith(".md")) return true;
  return false;
}

function copySingleFile(srcPath, destPath) {
  if (!existsSync(srcPath)) {
    throw new Error(`Required allowlisted source file missing: ${srcPath}`);
  }
  const st = lstatSync(srcPath);
  if (!st.isFile()) {
    throw new Error(`Expected regular file at ${srcPath}`);
  }
  mkdirSync(path.dirname(destPath), { recursive: true });
  copyFileSync(srcPath, destPath);
}

function copyDirectoryAllowlisted(srcDir, destDir, relBase, copiedFiles) {
  if (!existsSync(srcDir)) {
    throw new Error(`Required allowlisted source directory missing: ${srcDir}`);
  }
  mkdirSync(destDir, { recursive: true });

  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.name.startsWith(".")) continue;

    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relPath = `${relBase}/${entry.name}`;

    if (entry.isDirectory()) {
      if (EXCLUDED_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      copyDirectoryAllowlisted(srcPath, destPath, relPath, copiedFiles);
    } else if (entry.isFile()) {
      if (isExcludedFileName(entry.name)) continue;
      copyFileSync(srcPath, destPath);
      copiedFiles.push(relPath);
    }
  }
}

export function verifyDist(outDir) {
  const resolvedOut = path.resolve(outDir);
  if (!existsSync(resolvedOut) || !statSync(resolvedOut).isDirectory()) {
    throw new Error(`dist output directory does not exist: ${resolvedOut}`);
  }

  const violations = [];

  for (const rel of [
    ...ALLOWLISTED_ROOT_FILES,
    ...ALLOWLISTED_DATA_FILES,
    ...REQUIRED_COURSE_ENTRY_FILES,
    ...REQUIRED_TOOL_ENTRY_FILES,
  ]) {
    const full = path.join(resolvedOut, rel);
    if (!existsSync(full) || !lstatSync(full).isFile()) {
      violations.push(`Missing required public file: ${rel}`);
    }
  }

  const shardsDir = path.join(resolvedOut, "data", "shards");
  if (
    !existsSync(shardsDir) ||
    !statSync(shardsDir).isDirectory() ||
    readdirSync(shardsDir).filter((f) => f.endsWith(".json")).length === 0
  ) {
    violations.push("Missing compiled question shards in data/shards/");
  }

  const vocabManifest = path.join(resolvedOut, "vocab", "data", "manifest.json");
  if (!existsSync(vocabManifest) || !lstatSync(vocabManifest).isFile()) {
    violations.push("Missing required public file: vocab/data/manifest.json");
  }
  const vocabShardsDir = path.join(resolvedOut, "vocab", "data", "shards");
  if (
    !existsSync(vocabShardsDir) ||
    !statSync(vocabShardsDir).isDirectory() ||
    readdirSync(vocabShardsDir).filter((f) => f.endsWith(".json")).length === 0
  ) {
    violations.push("Missing compiled vocabulary shards in vocab/data/shards/");
  }

  const routesFile = path.join(resolvedOut, "_routes.json");
  if (existsSync(routesFile) && lstatSync(routesFile).isFile()) {
    try {
      const routesConfig = JSON.parse(readFileSync(routesFile, "utf8"));
      violations.push(...validateRoutesConfig(routesConfig));
    } catch (err) {
      violations.push(
        `Invalid _routes.json: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  let fileCount = 0;

  function walk(currentDir, relPrefix) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const lowerName = entry.name.toLowerCase();

      if (entry.isSymbolicLink()) {
        violations.push(`Blocked symlink in dist: ${relPath}`);
        continue;
      }

      if (entry.name.startsWith(".")) {
        violations.push(`Blocked dotfile/dotdir in dist: ${relPath}`);
        continue;
      }

      if (!relPrefix) {
        if (BLOCKED_TOP_LEVEL_NAMES.has(lowerName)) {
          violations.push(`Blocked top-level entry in dist: ${relPath}`);
          continue;
        }
        if (entry.isFile() && BLOCKED_ROOT_FILENAMES.has(lowerName)) {
          violations.push(`Blocked root file in dist: ${relPath}`);
          continue;
        }
      }

      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(lowerName)) {
          violations.push(`Blocked internal directory in dist: ${relPath}`);
          continue;
        }
        if (relPath.toLowerCase() === "data/chapters") {
          violations.push(`Blocked non-allowlisted directory in dist: ${relPath}`);
          continue;
        }
        walk(path.join(currentDir, entry.name), relPath);
      } else if (entry.isFile()) {
        if (lowerName.endsWith(".md") || lowerName.endsWith(".pyc")) {
          violations.push(`Blocked file extension in dist: ${relPath}`);
          continue;
        }
        if (lowerName.endsWith(".html")) {
          const html = readFileSync(path.join(currentDir, entry.name), "utf8");
          const expectedGate = expectedRootScriptSrc(relPath, "holiday-gate.js");
          if (!hasScriptTag(html, expectedGate)) {
            violations.push(
              `HTML entry page missing holiday-gate.js (${expectedGate}): ${relPath}`,
            );
          }
          const forbiddenSkater = expectedRootScriptSrc(relPath, "christmas-skater.js");
          if (hasScriptTag(html, forbiddenSkater)) {
            violations.push(
              `HTML entry page must not eagerly load christmas-skater.js (${forbiddenSkater}): ${relPath}`,
            );
          }
          if (COURSE_HTML_FILES.has(relPath)) {
            for (const optScript of ["materials.js", "ai-tutor.js"]) {
              const forbiddenOpt = expectedRootScriptSrc(relPath, optScript);
              if (hasScriptTag(html, forbiddenOpt)) {
                violations.push(
                  `Course page must not eagerly load ${optScript} (${forbiddenOpt}): ${relPath}`,
                );
              }
            }
          }
          if (relPath === "index.html" && hasScriptTag(html, "materials.js")) {
            violations.push("Portal index.html must not eagerly load materials.js");
          }
        }
        fileCount += 1;
      }
    }
  }

  walk(resolvedOut, "");

  if (violations.length > 0) {
    throw new Error(
      `dist verification failed with ${violations.length} violation(s):\n- ${violations.join("\n- ")}`,
    );
  }

  return { ok: true, fileCount, outDir: resolvedOut };
}

// Fingerprint the public output only. Identical rebuilds keep the same release.
function stampRelease(outDir, files) {
  if (!files.includes("assets/update.js")) throw new Error("Missing assets/update.js");
  const release = createHash("sha256");
  const hashes = new Map();
  for (const rel of [...files].sort()) {
    const digest = createHash("sha256").update(readFileSync(path.join(outDir, rel))).digest("hex");
    hashes.set(rel, digest.slice(0, 16));
    release.update(rel + "\0" + digest);
  }
  const version = release.digest("hex").slice(0, 16);
  writeFileSync(path.join(outDir, "assets/version.json"), JSON.stringify({ version }));
  files.push("assets/version.json");

  for (const rel of files.filter(name => name.endsWith(".html"))) {
    const file = path.join(outDir, rel);
    const dir = path.posix.dirname(rel);
    const src = path.posix.relative(dir, "assets/update.js");
    const tag = `<script defer src="${src}" data-release="${version}"></script>`;
    const html = readFileSync(file, "utf8").replace("</head>", `  ${tag}\n</head>`);
    // Keep unchanged JS and CSS URLs stable across unrelated deployments.
    writeFileSync(file, html.replace(/\b(src|href)="([^"?#]+\.(?:js|css))"/g, (match, attr, url) => {
      const hash = hashes.get(path.posix.join(dir, url));
      return hash ? `${attr}="${url}?v=${hash}"` : match;
    }));
  }
}

export function buildDist({
  rootDir = DEFAULT_ROOT_DIR,
  outDir = path.join(rootDir, "dist"),
  verify = true,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedOut = path.resolve(outDir);

  if (resolvedOut === resolvedRoot) {
    throw new Error("Refusing to use repository root as dist output directory");
  }

  if (existsSync(resolvedOut)) {
    const standardOutput = path.join(resolvedRoot, "dist");
    if (resolvedOut !== standardOutput || !lstatSync(resolvedOut).isDirectory()) {
      throw new Error("Refusing to replace an existing custom dist output directory");
    }
    rmSync(resolvedOut, { recursive: true });
  }
  mkdirSync(resolvedOut, { recursive: true });

  const copiedFiles = [];

  for (const rel of [...ALLOWLISTED_ROOT_FILES, ...ALLOWLISTED_DATA_FILES]) {
    copySingleFile(path.join(resolvedRoot, rel), path.join(resolvedOut, rel));
    copiedFiles.push(rel);
  }

  for (const relDir of ALLOWLISTED_PUBLIC_DIRS) {
    copyDirectoryAllowlisted(
      path.join(resolvedRoot, relDir),
      path.join(resolvedOut, relDir),
      relDir,
      copiedFiles,
    );
  }

  stampRelease(resolvedOut, copiedFiles);
  const verification = verify ? verifyDist(resolvedOut) : null;
  return { outDir: resolvedOut, copiedFiles, verification };
}

function parseArgs(argv) {
  let outDir = path.join(DEFAULT_ROOT_DIR, "dist");
  let verifyOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--verify-only") {
      verifyOnly = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { outDir, verifyOnly };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const { outDir, verifyOnly } = parseArgs(process.argv.slice(2));
    if (verifyOnly) {
      const result = verifyDist(outDir);
      console.log(
        `OK: verified ${result.fileCount} public files in ${result.outDir}`,
      );
    } else {
      const start = Date.now();
      const result = buildDist({ rootDir: DEFAULT_ROOT_DIR, outDir, verify: true });
      const elapsedMs = Date.now() - start;
      console.log(
        `OK: built and verified ${result.copiedFiles.length} public files in ${result.outDir} (${elapsedMs}ms)`,
      );
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
