import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_OUTPUT_PATH,
  diffVocabDatasets,
  extractVocabPayload,
  formatVocabBundle,
  parseExistingBundle,
  runSync,
  validateVocabDataset,
} from "./sync-vocab.mjs";

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "vocab-sync-test-"));

function makeSampleDataset(overrides = {}) {
  return {
    subjects: {
      medical_english: "医学英语",
      biochemistry: "生物化学",
    },
    langs: {
      greek: "希腊语",
      latin: "拉丁语",
    },
    entries: [
      {
        id: "me1",
        w: "hemi-",
        en: "half",
        zh: "半",
        t: "prefix",
        subj: "medical_english",
        cats: [["medical_english", "前缀·数词"]],
        tier: "core",
      },
      {
        id: "bio1",
        w: "amino acid",
        en: "amino acid",
        zh: "氨基酸",
        t: "word",
        subj: "biochemistry",
        cats: [["biochemistry", "蛋白质的结构与功能"]],
        tier: "recog",
      },
    ],
    ...overrides,
  };
}

try {
  // 1. Extract payload from single-file HTML and raw JSON
  const sample = makeSampleDataset();
  const sampleHtml = `<!doctype html><html><body><script id="DIC_DATA" type="application/json">${JSON.stringify(sample)}</script></body></html>`;
  const fromHtml = extractVocabPayload(sampleHtml, "fixture.html");
  assert.equal(fromHtml.entries.length, 2);
  assert.equal(fromHtml.entries[0].id, "me1");

  const fromJson = extractVocabPayload(JSON.stringify(sample), "fixture.json");
  assert.equal(fromJson.entries.length, 2);

  assert.throws(
    () => extractVocabPayload("<html><body>no data</body></html>", "broken.html"),
    /DIC_DATA/,
  );

  // 2. Schema & ID validation
  assert.equal(validateVocabDataset(sample).ok, true);

  const dupId = makeSampleDataset({
    entries: [sample.entries[0], { ...sample.entries[1], id: "me1" }],
  });
  const dupRes = validateVocabDataset(dupId);
  assert.equal(dupRes.ok, false);
  assert.ok(dupRes.errors.some((e) => e.includes("Duplicate entry id")));

  const badId = makeSampleDataset({
    entries: [{ ...sample.entries[0], id: "bad/id with space" }],
  });
  assert.equal(validateVocabDataset(badId).ok, false);

  const badTier = makeSampleDataset({
    entries: [{ ...sample.entries[0], tier: "unknown_tier" }],
  });
  assert.equal(validateVocabDataset(badTier).ok, false);

  // 3. Bundle serialization escapes script-closing sequences safely
  const xssSample = makeSampleDataset({
    entries: [{ ...sample.entries[0], remark: "</script><img src=x>" }],
  });
  const bundleText = formatVocabBundle(xssSample, { sourceRepo: "Wintlin776/SomethingMayHelp" });
  assert.equal(bundleText.includes("</script>"), false);
  const parsedBundle = parseExistingBundle(bundleText);
  assert.equal(parsedBundle.entries[0].remark, "</script><img src=x>");
  assert.equal(parsedBundle.meta.entryCount, 1);

  // 4. Diff & ID-removal guard via runSync
  const srcV1 = path.join(tmpDir, "v1.html");
  const srcV2 = path.join(tmpDir, "v2.html");
  const outBundle = path.join(tmpDir, "vocab.js");
  writeFileSync(srcV1, sampleHtml, "utf8");

  const sync1 = await runSync({
    from: srcV1,
    out: outBundle,
    repo: "Wintlin776/SomethingMayHelp",
    ref: "master",
    file: "v1.html",
    check: false,
    allowRemovedIds: false,
  });
  assert.equal(sync1.stats.entryCount, 2);

  const v2Removed = makeSampleDataset({ entries: [sample.entries[0]] });
  writeFileSync(srcV2, JSON.stringify(v2Removed), "utf8");
  await assert.rejects(
    () =>
      runSync({
        from: srcV2,
        out: outBundle,
        repo: "Wintlin776/SomethingMayHelp",
        ref: "master",
        file: "v2.json",
        check: false,
        allowRemovedIds: false,
      }),
    /Refusing to remove 1 existing entry ID/,
  );

  // Explicit opt-in allows removal
  const sync2 = await runSync({
    from: srcV2,
    out: outBundle,
    repo: "Wintlin776/SomethingMayHelp",
    ref: "master",
    file: "v2.json",
    check: false,
    allowRemovedIds: true,
  });
  assert.equal(sync2.diff.removed.length, 1);
  assert.equal(sync2.diff.removed[0], "bio1");

  const diffCheck = diffVocabDatasets(sample, {
    ...sample,
    entries: [
      { ...sample.entries[0], tier: "recog" },
      sample.entries[1],
      { ...sample.entries[1], id: "bio2", w: "peptide", zh: "肽" },
    ],
  });
  assert.deepEqual(diffCheck.added, ["bio2"]);
  assert.deepEqual(diffCheck.removed, []);
  assert.equal(diffCheck.tierChanged.length, 1);

  // 5. Validate real repository vocab/data/vocab.js if present
  if (existsSync(DEFAULT_OUTPUT_PATH)) {
    const realData = parseExistingBundle(readFileSync(DEFAULT_OUTPUT_PATH, "utf8"));
    const realValidation = validateVocabDataset(realData);
    assert.equal(realValidation.ok, true, `vocab/data/vocab.js invalid: ${realValidation.errors.join("; ")}`);
    assert.ok(realValidation.stats.entryCount >= 2000, "Expected full vocabulary dataset (>= 2000 entries)");
    assert.equal(realData.meta?.sourceRepo, "Wintlin776/SomethingMayHelp");
  }

  console.log("OK: vocabulary sync extraction, validation, escaping, ID-removal guard, and bundle checks");
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
