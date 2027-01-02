import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ALLOWLISTED_DATA_FILES,
  ALLOWLISTED_ROOT_FILES,
  DEFAULT_ROOT_DIR,
  buildDist,
  getExpectedRoutesExclude,
  verifyDist,
} from "./build-dist.mjs";

const tmpBase = mkdtempSync(path.join(os.tmpdir(), "biochem-dist-test-"));

try {
  // 1. Build real repository into a temporary dist directory and verify output
  const realOut = path.join(tmpBase, "dist-real");
  const protectedOut = path.join(tmpBase, "existing");
  mkdirSync(protectedOut);
  const canary = path.join(protectedOut, "keep.txt");
  writeFileSync(canary, "must be preserved");
  assert.throws(
    () => buildDist({ rootDir: DEFAULT_ROOT_DIR, outDir: protectedOut }),
    /Refusing to replace an existing custom/,
  );
  assert.equal(readFileSync(canary, "utf8"), "must be preserved");

  const result = buildDist({
    rootDir: DEFAULT_ROOT_DIR,
    outDir: realOut,
    verify: true,
  });

  assert.equal(result.verification.ok, true);
  assert.ok(result.copiedFiles.length > 50, "Expected public files to be copied");

  const { version } = JSON.parse(readFileSync(path.join(realOut, "assets/version.json")));
  assert.match(version, /^[a-f0-9]{16}$/);
  assert.ok(existsSync(path.join(realOut, "assets/update.js")));
  for (const rel of result.copiedFiles.filter(name => name.endsWith(".html"))) {
    const html = readFileSync(path.join(realOut, rel), "utf8");
    const src = path.posix.relative(path.posix.dirname(rel), "assets/update.js");
    assert.ok(html.includes(`src="${src}?v=`), rel);
    assert.ok(html.includes(`data-release="${version}"`), rel);
    assert.match(html, /shared\.css\?v=[a-f0-9]{16}/);
  }

  // Only HTML entry points are transformed.
  for (const rel of [...ALLOWLISTED_ROOT_FILES, ...ALLOWLISTED_DATA_FILES]) {
    if (rel.endsWith(".html")) continue;
    const srcBuf = readFileSync(path.join(DEFAULT_ROOT_DIR, rel));
    const dstBuf = readFileSync(path.join(realOut, rel));
    assert.ok(srcBuf.equals(dstBuf), `Copied file mismatch: ${rel}`);
  }

  // Verify key public course and asset files exist
  for (const rel of [
    "assets/fig15_1.png",
    "assets/fig17_2.png",
    "vendor/katex/katex.min.js",
    "vendor/katex/katex.min.css",
    "data/shards/ch01.json",
    "anatomy/index.html",
    "anatomy/data/manifest.json",
    "anatomy/data/questions.js",
    "histology/index.html",
    "histology/subject.html",
    "theme.js",
    "histology/microscopy/index.html",
    "histology/microscopy/electron.html",
    "histology/microscopy/microscopy.js",
    "immunology/index.html",
    "immunology/data/manifest.json",
    "mayuan/index.html",
    "mayuan/data/manifest.json",
    "vocab/index.html",
    "vocab/vocab.css",
    "vocab/vocab.js",
    "vocab/data/manifest.json",
    "vocab/data/shards/biochemistry.json",
    "vocab/data/vocab.js",
  ]) {
    assert.equal(
      existsSync(path.join(realOut, rel)),
      true,
      `Expected public file in dist: ${rel}`,
    );
  }

  // Verify internal files, dotfiles, scripts, functions, and data/chapters are excluded
  for (const blocked of [
    "scripts",
    "scripts/d1-schema.sql",
    "functions",
    "functions/_middleware.js",
    "AGENTS.md",
    "README.md",
    "DESIGN.md",
    "PRODUCT.md",
    ".git",
    ".gitignore",
    ".impeccable",
    "data/raw",
    "data/chapters",
    "ios",
  ]) {
    assert.equal(
      existsSync(path.join(realOut, blocked)),
      false,
      `Internal path must not exist in dist: ${blocked}`,
    );
  }

  // 2. Verify verifyDist() rejects injected blocked files, dotfiles, and raw/ directories
  const injectedCases = [
    { rel: "AGENTS.md", content: "internal" },
    { rel: ".dev.vars", content: "SECRET=1" },
    { rel: "scripts/d1-schema.sql", content: "CREATE TABLE t (id INT);" },
    { rel: "histology/data/raw/inert-canary.txt", content: "canary" },
    { rel: "anatomy/.DS_Store", content: "mac" },
    { rel: "ios/MedQuizApp.swift", content: "import SwiftUI" },
  ];

  for (const testCase of injectedCases) {
    const target = path.join(realOut, testCase.rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, testCase.content);
    assert.throws(
      () => verifyDist(realOut),
      /dist verification failed/,
      `verifyDist must reject injected ${testCase.rel}`,
    );
    rmSync(target, { force: true });
    if (testCase.rel.includes("/")) {
      const topSegment = testCase.rel.split("/")[0];
      if (topSegment === "scripts" || topSegment === "ios") {
        rmSync(path.join(realOut, topSegment), { recursive: true, force: true });
      } else if (testCase.rel.includes("/raw/")) {
        rmSync(path.join(realOut, "histology/data/raw"), {
          recursive: true,
          force: true,
        });
      }
    }
  }
  assert.equal(verifyDist(realOut).ok, true);

  // 2b. Verify verifyDist() rejects an HTML entry page missing holiday-gate.js or eagerly loading christmas-skater.js
  {
    const htmlWithoutGate = path.join(realOut, "extra-page.html");
    writeFileSync(htmlWithoutGate, "<!doctype html><html><head></head><body></body></html>");
    assert.throws(
      () => verifyDist(realOut),
      /HTML entry page missing holiday-gate\.js/,
      "verifyDist must reject HTML entry pages missing holiday-gate.js",
    );
    writeFileSync(
      htmlWithoutGate,
      '<!doctype html><html><head><script defer src="christmas-skater.js"></script><script defer src="holiday-gate.js"></script></head><body></body></html>',
    );
    assert.throws(
      () => verifyDist(realOut),
      /must not eagerly load christmas-skater\.js/,
      "verifyDist must reject HTML entry pages eagerly loading christmas-skater.js",
    );
    rmSync(htmlWithoutGate, { force: true });
    assert.equal(verifyDist(realOut).ok, true);
  }

  // 2c. Verify verifyDist() rejects an out-of-sync or unsafe _routes.json
  {
    const routesPath = path.join(realOut, "_routes.json");
    const originalRoutes = readFileSync(routesPath, "utf8");
    try {
      const parsed = JSON.parse(originalRoutes);
      const missingAppJs = {
        ...parsed,
        exclude: parsed.exclude.filter((p) => p !== "/app.js"),
      };
      writeFileSync(routesPath, JSON.stringify(missingAppJs, null, 2));
      assert.throws(
        () => verifyDist(realOut),
        /missing allowlisted static exclusion: \/app\.js/,
        "verifyDist must reject _routes.json missing an allowlisted static file",
      );

      const unsafeWildcard = {
        ...parsed,
        exclude: [...parsed.exclude, "/histology/*"],
      };
      writeFileSync(routesPath, JSON.stringify(unsafeWildcard, null, 2));
      assert.throws(
        () => verifyDist(realOut),
        /must not exclude wildcard parent prefix: \/histology\/\*/,
        "verifyDist must reject unsafe wildcard course exclusions in _routes.json",
      );
    } finally {
      writeFileSync(routesPath, originalRoutes);
    }
    assert.equal(verifyDist(realOut).ok, true);
  }

  // 3. Isolated fixture test with synthetic raw/ and dotfile canaries in course dirs
  const fixtureRoot = path.join(tmpBase, "fixture-root");
  const fixtureOut = path.join(tmpBase, "fixture-dist");

  function fixtureContent(rel) {
    if (rel === "_routes.json") {
      return JSON.stringify(
        {
          version: 1,
          include: ["/*"],
          exclude: getExpectedRoutesExclude(),
        },
        null,
        2,
      );
    }
    if (rel.endsWith(".html")) {
      const depth = rel.split("/").length - 1;
      const src = `${"../".repeat(depth)}holiday-gate.js`;
      return `<!doctype html><html><head><script defer src="${src}"></script></head><body>${rel}</body></html>`;
    }
    return `fixture:${rel}`;
  }

  for (const rel of [...ALLOWLISTED_ROOT_FILES, ...ALLOWLISTED_DATA_FILES]) {
    const full = path.join(fixtureRoot, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, fixtureContent(rel));
  }
  for (const rel of [
    "assets/fig.png",
    "assets/update.js",
    "vendor/katex/katex.min.js",
    "data/shards/ch01.json",
    "data/raw/inert-canary.txt",
    "data/chapters/ch01.json",
    "anatomy/index.html",
    "anatomy/data/raw/canary.pdf",
    "anatomy/.env",
    "histology/index.html",
    "histology/subject.html",
    "histology/microscopy/index.html",
    "histology/microscopy/electron.html",
    "histology/data/raw/canary.txt",
    "immunology/index.html",
    "mayuan/index.html",
    "vocab/index.html",
    "vocab/vocab.css",
    "vocab/vocab.js",
    "vocab/data/manifest.json",
    "vocab/data/shards/biochemistry.json",
    "vocab/data/vocab.js",
    "scripts/d1-schema.sql",
    "functions/_middleware.js",
    "AGENTS.md",
    "README.md",
    ".dev.vars",
    ".impeccable/design.json",
  ]) {
    const full = path.join(fixtureRoot, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, fixtureContent(rel));
  }

  const fixtureResult = buildDist({
    rootDir: fixtureRoot,
    outDir: fixtureOut,
    verify: true,
  });
  assert.equal(fixtureResult.verification.ok, true);
  assert.equal(existsSync(path.join(fixtureOut, "data/raw/inert-canary.txt")), false);
  assert.equal(existsSync(path.join(fixtureOut, "anatomy/data/raw/canary.pdf")), false);
  assert.equal(existsSync(path.join(fixtureOut, "anatomy/.env")), false);
  assert.equal(existsSync(path.join(fixtureOut, "histology/data/raw/canary.txt")), false);
  assert.equal(existsSync(path.join(fixtureOut, "scripts/d1-schema.sql")), false);
  assert.equal(existsSync(path.join(fixtureOut, ".dev.vars")), false);
  assert.equal(existsSync(path.join(fixtureOut, "AGENTS.md")), false);
  assert.equal(existsSync(path.join(fixtureOut, "anatomy/index.html")), true);

  console.log(
    `OK: dist build allowlist, custom output preservation, canary exclusion, and verifyDist checks (${result.copiedFiles.length} public files)`,
  );
} finally {
  rmSync(tmpBase, { recursive: true, force: true });
}
