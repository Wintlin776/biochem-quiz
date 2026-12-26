#!/usr/bin/env node
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");

export const ALLOWLISTED_ROOT_FILES = [
  "index.html",
  "biochem.html",
  "admin.html",
  "admin.js",
  "ai-tutor.js",
  "app.js",
  "course-config.js",
  "course-loader.js",
  "portal.css",
  "portal.js",
  "materials.js",
  "shared.css",
  "live-announcer.js",
  "focus-manager.js",
  "styles.css",
  "theme.js",
  "utils.js",
  "script-loader.js",
  "holiday-gate.js",
  "christmas-skater.js",
  "_headers",
  "_routes.json",
];

export const ALLOWLISTED_DATA_FILES = [
  "data/manifest.json",
  "data/questions.js",
];

export const ALLOWLISTED_PUBLIC_DIRS = [
  "assets",
  "vendor",
  "data/shards",
  "anatomy",
  "histology",
  "immunology",
  "mayuan",
];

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
]);

const BLOCKED_ROOT_FILENAMES = new Set([
  "agents.md",
  "readme.md",
  "design.md",
  "product.md",
  "claude.md",
  ".gitignore",
  ".dev.vars",
]);

const REQUIRED_COURSE_ENTRY_FILES = [
  "anatomy/index.html",
  "histology/index.html",
  "histology/subject.html",
  "histology/microscopy/index.html",
  "immunology/index.html",
  "mayuan/index.html",
];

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
