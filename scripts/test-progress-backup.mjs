import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const courseConfigSource = readFileSync(path.join(repoRoot, "course-config.js"), "utf8");
const progressBackupSource = readFileSync(path.join(repoRoot, "progress-backup.js"), "utf8");
const portalSource = readFileSync(path.join(repoRoot, "portal.js"), "utf8");
const appSource = readFileSync(path.join(repoRoot, "app.js"), "utf8");

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function createBackupSandbox(initialStorage = {}) {
  const storage = createMemoryStorage(initialStorage);
  const downloads = [];
  const sandbox = {
    localStorage: storage,
    URL: {
      createObjectURL() { return "blob:test-backup"; },
      revokeObjectURL() {},
    },
    Blob: class MockBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts && opts.type;
      }
    },
    document: {
      body: {
        appendChild(el) { return el; },
      },
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          href: "",
          download: "",
          click() { downloads.push({ download: this.download, href: this.href }); },
          remove() {},
        };
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(courseConfigSource, ctx, { filename: "course-config.js" });
  vm.runInContext(progressBackupSource, ctx, { filename: "progress-backup.js" });
  return { sandbox, storage, downloads, api: sandbox.QuizProgressBackup };
}

// 1. Verify HTML script wiring across portal, all 5 course pages, and histology microscopy
{
  const expectedScripts = [
    ["index.html", 'src="progress-backup.js"'],
    ["biochem.html", 'src="progress-backup.js"'],
    ["histology/index.html", 'src="../progress-backup.js"'],
    ["immunology/index.html", 'src="../progress-backup.js"'],
    ["mayuan/index.html", 'src="../progress-backup.js"'],
    ["anatomy/index.html", 'src="../progress-backup.js"'],
    ["histology/microscopy/index.html", 'src="../../progress-backup.js"'],
  ];
  for (const [relPath, snippet] of expectedScripts) {
    const html = readFileSync(path.join(repoRoot, relPath), "utf8");
    assert.ok(html.includes(snippet), `${relPath} must load ${snippet}`);
  }

  const indexHtml = readFileSync(path.join(repoRoot, "index.html"), "utf8");
  for (const id of [
    "btnPortalBackup",
    "portalBackupModal",
    "portalBackupLiveSummary",
    "btnPortalExportAll",
    "btnPortalSelectBackup",
    "portalBackupFileInput",
    "portalBackupPreview",
    "portalBackupModeMerge",
    "portalBackupModeOverwrite",
    "portalBackupOverwriteConfirm",
    "btnConfirmPortalImport",
  ]) {
    assert.ok(indexHtml.includes(`id="${id}"`), `index.html must include id="${id}"`);
  }

  for (const courseHtml of [
    "biochem.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
    "anatomy/index.html",
  ]) {
    const html = readFileSync(path.join(repoRoot, courseHtml), "utf8");
    assert.ok(html.includes('id="btnConfirmMergeImport"'), `${courseHtml} must include #btnConfirmMergeImport`);
    assert.ok(html.includes('id="btnConfirmImport"'), `${courseHtml} must include #btnConfirmImport`);
    assert.ok(html.includes('id="btnModalExportMd"'), `${courseHtml} must preserve Markdown study export`);
    assert.ok(html.includes('id="btnModalExportAnki"'), `${courseHtml} must preserve Anki TSV study export`);
  }
}

// 2. Test buildAllCourseBundle, getLocalSummary, mergeMemories, mergeMicroscopyGrades, and parseBackupPayload
{
  const { api, storage } = createBackupSandbox({
    biochem_quiz_memory_v1: JSON.stringify({
      version: 1,
      updatedAt: 2000,
      prefsUpdatedAt: 2000,
      sessionUpdatedAt: 2000,
      records: {
        "ch01-001": { status: "mastered", updatedAt: 2000, note: "本地较新笔记", attempts: 3, wrongCount: 1, tags: ["重点"], tagMeta: { 重点: { active: true, ts: 2000 } } },
        "ch01-002": { status: "wrong", updatedAt: 1000, note: "旧笔记", attempts: 1, wrongCount: 1 },
      },
      prefs: { theme: "dark", showEnglish: true, autoNext: false, keyboardShortcuts: true, chapterTags: {} },
      lastSession: { mode: "practice", chapter: 1, typeFilter: "all", statusFilter: "all", questionId: "ch01-001" },
      examHistory: [{ date: 100, score: 80, pendingSelfGrade: 0 }],
    }),
    histology_quiz_memory_v1: JSON.stringify({
      version: 1,
      updatedAt: 1500,
      records: { "h-01": { status: "correct", updatedAt: 1500 } },
    }),
    "histology-light-microscope-v1": JSON.stringify({ s1: "right", s2: "wrong" }),
    "histology-em-microscope-v1": JSON.stringify({ em1: "right" }),
  });

  const bundle = api.buildAllCourseBundle({ exportedAt: "2026-12-26T00:00:00.000Z" });
  assert.equal(bundle.bundleVersion, 2);
  assert.deepEqual(Object.keys(bundle.courses), ["biochem", "histology", "immunology", "mayuan", "anatomy"]);
  assert.equal(Object.keys(bundle.courses.biochem.records).length, 2);
  assert.equal(Object.keys(bundle.courses.histology.records).length, 1);
  assert.equal(bundle.microscopy.light.s1, "right");
  assert.equal(bundle.microscopy.light.s2, "wrong");
  assert.equal(bundle.microscopy.electron.em1, "right");

  const summary = api.getLocalSummary();
  assert.equal(summary.courseCount, 5);
  assert.equal(summary.totalRecords, 3);
  assert.equal(summary.lightCount, 2);
  assert.equal(summary.electronCount, 1);

  // Merge memories preserves newer local record, updates older record from incoming, merges tags & examHistory
  const localMem = JSON.parse(storage.getItem("biochem_quiz_memory_v1"));
  const incomingMem = {
    version: 1,
    updatedAt: 3000,
    records: {
      "ch01-001": { status: "wrong", updatedAt: 1500, note: "较旧笔记", attempts: 1, wrongCount: 2, tags: ["高频"], tagMeta: { 高频: { active: true, ts: 2500 } } },
      "ch01-002": { status: "mastered", updatedAt: 3000, note: "已订正", attempts: 2, wrongCount: 1 },
      "ch01-003": { status: "correct", updatedAt: 2800 },
    },
    examHistory: [{ date: 200, score: 92, pendingSelfGrade: 0 }],
  };
  const merged = api.mergeMemories(localMem, incomingMem);
  assert.equal(merged.records["ch01-001"].status, "mastered", "Newer local record must win");
  assert.equal(merged.records["ch01-001"].note, "本地较新笔记", "Newer local note must be preserved");
  assert.equal(merged.records["ch01-001"].attempts, 3);
  assert.equal(merged.records["ch01-001"].wrongCount, 2);
  assert.deepEqual([...merged.records["ch01-001"].tags], ["重点", "高频"]);
  assert.equal(merged.records["ch01-002"].status, "mastered", "Newer incoming record must update older local record");
  assert.equal(merged.records["ch01-003"].status, "correct", "New incoming record must be added");
  assert.equal(merged.examHistory.length, 2, "Exam histories must be merged");

  // Merge microscopy preserves local slides absent from backup and applies incoming right/wrong grades
  const mergedMicro = api.mergeMicroscopyGrades(
    { s1: "right", s2: "wrong", sLocalOnly: "right" },
    { s2: "right", s3: "wrong" },
  );
  assert.equal(mergedMicro.s1, "right");
  assert.equal(mergedMicro.s2, "right");
  assert.equal(mergedMicro.sLocalOnly, "right", "Local slide absent from backup must be preserved");
  assert.equal(mergedMicro.s3, "wrong");

  // Parse v2 bundle
  const parsedV2 = api.parseBackupPayload(JSON.stringify(bundle));
  assert.equal(parsedV2.format, "v2");
  assert.equal(parsedV2.summary.totalRecords, 3);
  assert.equal(parsedV2.summary.lightCount, 2);
  assert.equal(parsedV2.summary.electronCount, 1);

  // Parse legacy v1 single-course backup (explicit course & default biochem)
  const parsedV1 = api.parseBackupPayload(JSON.stringify({
    course: "immunology",
    version: 1,
    records: { "im-1": { status: "correct", updatedAt: 100 } },
  }));
  assert.equal(parsedV1.format, "v1");
  assert.deepEqual([...parsedV1.courseKeys], ["immunology"]);
  assert.equal(parsedV1.summary.totalRecords, 1);

  const parsedLegacyBiochem = api.parseBackupPayload(JSON.stringify({
    records: { "bio-1": { status: "correct", updatedAt: 100 } },
  }));
  assert.equal(parsedLegacyBiochem.format, "v1");
  assert.deepEqual([...parsedLegacyBiochem.courseKeys], ["biochem"]);

  // Validation errors surface clear Chinese error messages
  assert.throws(() => api.parseBackupPayload("{not valid json"), /JSON 文件格式无法解析/);
  assert.throws(() => api.parseBackupPayload("[]"), /顶层内容必须为 JSON 对象/);
  assert.throws(() => api.parseBackupPayload(JSON.stringify({ bundleVersion: 99, courses: {} })), /不支持的备份包版本/);
  assert.throws(
    () => api.parseBackupPayload(JSON.stringify({ bundleVersion: 2, courses: { unknown_course: { records: {} } } })),
    /未知学科标识/,
  );
  assert.throws(
    () => api.parseBackupPayload(JSON.stringify({ bundleVersion: 2, microscopy: { light: { s1: "maybe" } } })),
    /无效状态/,
  );
  assert.throws(
    () => api.parseBackupPayload(JSON.stringify({ bundleVersion: 2, microscopy: { xray: {} } })),
    /未知的标本识图类型/,
  );
  assert.throws(
    () => api.parseBackupPayload(JSON.stringify({ course: "invalid", records: {} })),
    /未知学科标识/,
  );
}

// 3. Portal modal end-to-end VM test (live counts, v2 merge, v1 merge, overwrite confirmation & sync flags)
{
  const elements = new Map();
  function makeEl(id = "") {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      id,
      textContent: "",
      innerHTML: "",
      href: "",
      title: "",
      type: "",
      value: "",
      checked: false,
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      files: [],
      classList: {
        add(...ns) { ns.forEach(n => classes.add(n)); },
        remove(...ns) { ns.forEach(n => classes.delete(n)); },
        toggle(n, force) {
          if (force === undefined) {
            if (classes.has(n)) { classes.delete(n); return false; }
            classes.add(n); return true;
          }
          if (force) classes.add(n); else classes.delete(n);
          return Boolean(force);
        },
        contains(n) { return classes.has(n); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        for (const fn of list) fn(ev);
      },
      click() { this.dispatchEvent({ type: "click", currentTarget: this, target: this }); },
      appendChild(child) { this.children.push(child); return child; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest() { return null; },
      focus() {},
      select() {},
      remove() {},
    };
    return el;
  }
  function getEl(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  }

  const storage = createMemoryStorage({
    medical_quiz_shared_sync_key_v1: "shared-key-1234",
    biochem_quiz_memory_v1: JSON.stringify({
      version: 1,
      updatedAt: 5000,
      records: {
        "bio-1": { status: "mastered", updatedAt: 5000, note: "本地保留" },
      },
    }),
    "histology-light-microscope-v1": JSON.stringify({ localSlide: "right" }),
  });

  let openedModal = null;
  const downloads = [];
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    URLSearchParams,
    localStorage: storage,
    location: { protocol: "https:", search: "", pathname: "/", href: "https://example.test/" },
    history: { replaceState() {}, pushState() {} },
    URL: {
      createObjectURL() { return "blob:portal"; },
      revokeObjectURL() {},
    },
    Blob: class { constructor(parts) { this.parts = parts; } },
    FileReader: class {
      readAsText(file) {
        this.result = file._content;
        if (typeof this.onload === "function") this.onload();
      }
    },
    HTMLElement: Object,
    FocusManager: {
      initHeaderOverflowMenus() {},
      openModalDialog(dialog) { openedModal = dialog.id; },
      closeModalDialog() { openedModal = null; },
      setOverlayDrawerState() {},
    },
    LiveAnnouncer: { announce() {} },
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    scrollTo() {},
    document: {
      head: makeEl("head"),
      body: makeEl("body"),
      activeElement: null,
      getElementById: getEl,
      querySelector() { return null; },
      createElement(tag) {
        const el = makeEl(tag);
        if (tag === "a") {
          el.click = () => downloads.push(el.download);
        }
        return el;
      },
      addEventListener() {},
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(courseConfigSource, ctx, { filename: "course-config.js" });
  vm.runInContext(progressBackupSource, ctx, { filename: "progress-backup.js" });
  vm.runInContext(portalSource, ctx, { filename: "portal.js" });

  // Open backup modal & verify live counts
  getEl("btnPortalBackup").click();
  assert.equal(openedModal, "portalBackupModal");
  assert.ok(getEl("portalBackupLiveSummary").textContent.includes("5 门学科共 1 题记录"));
  assert.ok(getEl("portalBackupLiveSummary").textContent.includes("光镜 1 张"));

  // Export all-course bundle
  getEl("btnPortalExportAll").click();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0], /^medical-quiz-all-backup-\d{4}-\d{2}-\d{2}\.json$/);

  // Import v2 bundle in default merge mode
  const incomingV2 = {
    bundleVersion: 2,
    exportedAt: "2026-12-26T00:00:00.000Z",
    courses: {
      biochem: {
        version: 1,
        updatedAt: 4000,
        records: {
          "bio-1": { status: "wrong", updatedAt: 2000, note: "旧笔记" },
          "bio-2": { status: "correct", updatedAt: 4000 },
        },
      },
      histology: {
        version: 1,
        updatedAt: 6000,
        records: {
          "h-1": { status: "correct", updatedAt: 6000 },
        },
      },
    },
    microscopy: {
      light: { incomingSlide: "wrong" },
      electron: { em1: "right" },
    },
  };
  const fileInput = getEl("portalBackupFileInput");
  fileInput.files = [{ name: "medical-quiz-all-backup-2026-12-26.json", _content: JSON.stringify(incomingV2) }];
  fileInput.dispatchEvent({ type: "change", target: fileInput });
  assert.equal(getEl("btnConfirmPortalImport").disabled, false, "Merge confirm button must enable after valid file");
  getEl("btnConfirmPortalImport").click();

  // Verify merge preserved newer local bio-1, added bio-2 & h-1, preserved localSlide, refreshed DOM, and did NOT set replace: true
  const bioAfterMerge = JSON.parse(storage.getItem("biochem_quiz_memory_v1"));
  assert.equal(bioAfterMerge.records["bio-1"].status, "mastered");
  assert.equal(bioAfterMerge.records["bio-1"].note, "本地保留");
  assert.equal(bioAfterMerge.records["bio-2"].status, "correct");
  const lightAfterMerge = JSON.parse(storage.getItem("histology-light-microscope-v1"));
  assert.equal(lightAfterMerge.localSlide, "right");
  assert.equal(lightAfterMerge.incomingSlide, "wrong");
  const emAfterMerge = JSON.parse(storage.getItem("histology-em-microscope-v1"));
  assert.equal(emAfterMerge.em1, "right");
  assert.ok(getEl("bioProgressText").textContent.includes("已完成 2 /"), "Portal biochem card must refresh immediately");
  assert.ok(getEl("histoProgressText").textContent.includes("已完成 1 /"), "Portal histology card must refresh immediately");

  const bioSyncCfgAfterMerge = JSON.parse(storage.getItem("biochem_quiz_sync_cfg_v1"));
  assert.equal(bioSyncCfgAfterMerge.pending, true);
  assert.equal(bioSyncCfgAfterMerge.replace, false, "Merge import must NOT set replace: true");

  // Overwrite mode requires explicit confirmation checkbox and sets replace: true when cloud sync active
  fileInput.files = [{ name: "snapshot.json", _content: JSON.stringify(incomingV2) }];
  fileInput.dispatchEvent({ type: "change", target: fileInput });
  getEl("portalBackupModeOverwrite").checked = true;
  getEl("portalBackupModeOverwrite").dispatchEvent({ type: "change", target: getEl("portalBackupModeOverwrite") });
  assert.equal(getEl("btnConfirmPortalImport").disabled, true, "Overwrite must stay disabled until confirmation checkbox is checked");

  getEl("portalBackupOverwriteConfirm").checked = true;
  getEl("portalBackupOverwriteConfirm").dispatchEvent({ type: "change", target: getEl("portalBackupOverwriteConfirm") });
  assert.equal(getEl("btnConfirmPortalImport").disabled, false, "Overwrite enables after explicit checkbox confirmation");
  getEl("btnConfirmPortalImport").click();

  const bioAfterOverwrite = JSON.parse(storage.getItem("biochem_quiz_memory_v1"));
  assert.equal(bioAfterOverwrite.records["bio-1"].status, "wrong", "Overwrite must restore exact backup payload");
  const lightAfterOverwrite = JSON.parse(storage.getItem("histology-light-microscope-v1"));
  assert.equal(lightAfterOverwrite.localSlide, undefined, "Overwrite replaces microscopy grades");
  assert.equal(lightAfterOverwrite.incomingSlide, "wrong");
  const bioSyncCfgAfterOverwrite = JSON.parse(storage.getItem("biochem_quiz_sync_cfg_v1"));
  assert.equal(bioSyncCfgAfterOverwrite.pending, true);
  assert.equal(bioSyncCfgAfterOverwrite.replace, true, "Confirmed overwrite must set replace: true when cloud sync is active");
}

// 4. Verify app.js delegates merge helpers to window.QuizProgressBackup and supports merge-first + v2 slice import
{
  assert.ok(appSource.includes("window.QuizProgressBackup"), "app.js must use shared window.QuizProgressBackup");
  assert.ok(appSource.includes("btnConfirmMergeImport"), "app.js must wire #btnConfirmMergeImport");
  assert.ok(appSource.includes("parseBackupPayload"), "app.js must parse v1/v2 backups via QuizProgressBackup");
  assert.ok(appSource.includes("window.SyncMerge"), "app.js must delegate core merge logic to window.SyncMerge");
  assert.ok(!appSource.includes("function mergeRecord("), "app.js must not duplicate mergeRecord implementation");
}

console.log("OK: progress-backup.js v2/v1 bundle export/parse/validation, mergeMemories, mergeMicroscopyGrades, portal modal refresh/sync flags, and course HTML wiring verified");
