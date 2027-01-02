#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const require = createRequire(import.meta.url);
const StudyExport = require(path.join(ROOT, "study-export.js"));

// 1. Unit tests for raw inequalities, sub/sup HTML vs Unicode, fractions, and tables
{
  const sample = "蛋白质分子量 <10kD 且 >10%，pH<pI 时带正电，K<sub>m</sub> < 4.7，含 H<sub>2</sub>O 与 Ca<sup>2+</sup>、PrP<sup>Sc</sup>、C<sub>α</sub>。";

  const mdHtml = StudyExport.htmlToMarkdown(sample, { scientificMode: "html" });
  assert.ok(mdHtml.includes("<10kD"), "Markdown should preserve <10kD");
  assert.ok(mdHtml.includes(">10%"), "Markdown should preserve >10%");
  assert.ok(mdHtml.includes("pH<pI"), "Markdown should preserve pH<pI");
  assert.ok(mdHtml.includes("< 4.7"), "Markdown should preserve < 4.7");
  assert.ok(mdHtml.includes("K<sub>m</sub>"), "Markdown HTML mode preserves <sub>");
  assert.ok(mdHtml.includes("Ca<sup>2+</sup>"), "Markdown HTML mode preserves <sup>");

  const mdUni = StudyExport.htmlToMarkdown(sample, { scientificMode: "unicode" });
  assert.ok(mdUni.includes("H₂O"), "Markdown Unicode mode converts H<sub>2</sub>O -> H₂O");
  assert.ok(mdUni.includes("Ca²⁺"), "Markdown Unicode mode converts Ca<sup>2+</sup> -> Ca²⁺");
  assert.ok(mdUni.includes("Kₘ"), "Markdown Unicode mode converts K<sub>m</sub> -> Kₘ");
  assert.ok(mdUni.includes("PrP<sup>Sc</sup>"), "Markdown Unicode mode falls back to <sup> for unsupported Sc");
  assert.ok(mdUni.includes("C<sub>α</sub>"), "Markdown Unicode mode falls back to <sub> for unsupported α");
  assert.ok(mdUni.includes("<10kD") && mdUni.includes("pH<pI"), "Markdown Unicode mode preserves inequalities");

  const ankiHtml = StudyExport.htmlToAnkiHtml(sample, { scientificMode: "html" });
  assert.ok(ankiHtml.includes("&lt;10kD"), "Anki HTML escapes <10kD");
  assert.ok(ankiHtml.includes("&gt;10%"), "Anki HTML escapes >10%");
  assert.ok(ankiHtml.includes("pH&lt;pI"), "Anki HTML escapes pH<pI");
  assert.ok(ankiHtml.includes("&lt; 4.7"), "Anki HTML escapes < 4.7");
  assert.ok(ankiHtml.includes("H<sub>2</sub>O"), "Anki HTML preserves <sub>");
  assert.ok(ankiHtml.includes("Ca<sup>2+</sup>"), "Anki HTML preserves <sup>");

  const fracHtml = '<span class="math"><i>v</i> = <span class="frac"><span class="num"><i>V</i><sub>max</sub>[S]</span><span class="den"><i>K</i><sub>m</sub> + [S]</span></span></span>';
  const fracMd = StudyExport.htmlToMarkdown(fracHtml, { scientificMode: "html" });
  assert.equal(fracMd, "v = (V<sub>max</sub>[S]) / (K<sub>m</sub> + [S])");
}

// 2. Unit test for Anki TSV headers, escaping, single-line integrity, and Markdown pipe tables
{
  const tableHtml = "<table><thead><tr><th>结构层次</th><th>主要化学键</th></tr></thead><tbody><tr><td>一级结构</td><td>肽键（H<sub>2</sub>O 参与水解）</td></tr></tbody></table>";
  const q = {
    id: "bio-ch1-1",
    chapter: 1,
    num: 1,
    type: "term",
    subType: "名词解释",
    stem: "蛋白质的一级结构（分子量 <10kD）",
    answer: `由肽键维系 & 稳定。\n${tableHtml}`,
    explanation: "当 pH < 4.7 且 >10% 沉淀时发生变性。",
  };
  const recs = {
    "bio-ch1-1": { note: "笔记：分子量 <10kD 易透析，含 H<sub>2</sub>O。" },
  };
  const chapterMap = new Map([[1, { chapter: 1, title: "第一章 蛋白质的结构与功能" }]]);
  const opts = {
    courseId: "biochem",
    courseTitle: "生化与分子生物学",
    scopeLabel: "我的笔记（全书）",
    fileTag: "notes",
    chapterMap,
    scientificMode: "html",
    stamp: "2026-12-25",
  };

  const tsv = StudyExport.buildAnkiTsvDocument([q], id => recs[id], opts);
  const tsvLines = tsv.split("\n");
  assert.equal(tsvLines[0], "#separator:tab", "Anki TSV line 1 must be #separator:tab");
  assert.equal(tsvLines[1], "#html:true", "Anki TSV line 2 must be #html:true");
  assert.equal(tsvLines.length, 3, "Anki TSV should have 2 headers + 1 card row");
  const cols = tsvLines[2].split("\t");
  assert.equal(cols.length, 3, "Anki TSV row must have exactly 3 tab-separated columns");
  assert.ok(cols[0].includes("&lt;10kD"), "Front escapes <10kD");
  assert.ok(cols[1].includes("&amp;"), "Back escapes &");
  assert.ok(cols[1].includes("&lt; 4.7") && cols[1].includes("&gt;10%"), "Back escapes inequalities");
  assert.ok(cols[1].includes("<table><thead><tr><th>结构层次</th><th>主要化学键</th></tr></thead><tbody><tr><td>一级结构</td><td>肽键（H<sub>2</sub>O 参与水解）</td></tr></tbody></table>"), "Back preserves safe table & sub");

  const md = StudyExport.buildMarkdownDocument([q], id => recs[id], opts);
  assert.ok(md.includes("| 结构层次 | 主要化学键 |"), "Markdown converts table header to pipe row");
  assert.ok(md.includes("| --- | --- |"), "Markdown emits pipe table separator");
  assert.ok(md.includes("| 一级结构 | 肽键（H<sub>2</sub>O 参与水解） |"), "Markdown preserves sub inside pipe table cell");
  assert.ok(md.includes("<10kD") && md.includes("< 4.7") && md.includes(">10%"), "Markdown preserves raw inequalities");

  const escTableHtml = "<table><tr><th>Expr</th></tr><tr><td>a\\b | c\\|d</td></tr></table>";
  const escTableMd = StudyExport.htmlToMarkdown(escTableHtml, { scientificMode: "html" });
  assert.ok(escTableMd.includes("| a\\\\b \\| c\\\\\\|d |"), "Markdown table escapes backslashes before pipes");
}

// 3. Unit test for live filtering of cleared notes / resolved wrongs / unbookmarked items
{
  const list = [{ id: "q1" }, { id: "q2" }, { id: "q3" }];
  const recs = {
    q1: { note: "有效笔记", status: "wrong", wrongResolved: false, bookmarked: true },
    q2: { note: "   ", status: "wrong", wrongResolved: true, bookmarked: false },
    q3: { note: "", status: "correct", wrongResolved: false, bookmarked: true },
  };
  const notesRes = StudyExport.filterExportableQuestions(list, "notes", id => recs[id]);
  assert.equal(notesRes.active.length, 1);
  assert.equal(notesRes.active[0].id, "q1");
  assert.equal(notesRes.skippedCount, 2);

  const wrongRes = StudyExport.filterExportableQuestions(list, "wrong", id => recs[id]);
  assert.equal(wrongRes.active.length, 1);
  assert.equal(wrongRes.active[0].id, "q1");
  assert.equal(wrongRes.skippedCount, 2);

  const bmRes = StudyExport.filterExportableQuestions(list, "bookmark", id => recs[id]);
  assert.equal(bmRes.active.length, 2);
  assert.equal(bmRes.skippedCount, 1);

  // 3b. Custom tag:<name> and sharedSet export scopes
  const taggedList = [{ id: "q1" }, { id: "q2" }, { id: "q3" }, { id: "q4" }];
  const taggedRecs = {
    q1: { tags: ["期中高频考点", "易混淆酶"], note: "重要" },
    q2: { tags: ["期中高频考点"], outOfScope: true },
    q3: { tags: ["糖代谢难点"] },
    q4: { tags: [] },
  };
  const tagRes = StudyExport.filterExportableQuestions(
    taggedList,
    "tag:期中高频考点",
    id => taggedRecs[id],
    { isExcluded: q => Boolean(taggedRecs[q.id]?.outOfScope) }
  );
  assert.deepEqual(tagRes.active.map(q => q.id), ["q1"], "tag:<name> scope must include only non-excluded questions with the tag");
  assert.equal(tagRes.skippedCount, 3);

  const sharedRes = StudyExport.filterExportableQuestions(
    taggedList,
    "sharedSet",
    id => taggedRecs[id],
    {
      isExcluded: q => Boolean(taggedRecs[q.id]?.outOfScope),
      sharedSetIds: new Set(["q1", "q2", "q3"]),
    }
  );
  assert.deepEqual(sharedRes.active.map(q => q.id), ["q1", "q3"], "sharedSet scope must filter by sharedSetIds and exclude outOfScope questions");
  assert.equal(sharedRes.skippedCount, 2);
}

// 4. Exhaustive verification across all 5 real course question banks (2,957 sub/sup pairs & 36 tables)
{
  const courses = [
    { id: "biochem", file: "data/questions.js", key: "BIOCHEM_DATA" },
    { id: "histology", file: "histology/data/questions.js", key: "HISTOLOGY_DATA" },
    { id: "immunology", file: "immunology/data/questions.js", key: "IMMUNOLOGY_DATA" },
    { id: "mayuan", file: "mayuan/data/questions.js", key: "MAYUAN_DATA" },
    { id: "anatomy", file: "anatomy/data/questions.js", key: "ANATOMY_DATA" },
  ];

  let totalSubIn = 0;
  let totalSupIn = 0;
  let totalSubAnki = 0;
  let totalSupAnki = 0;
  let totalSubMd = 0;
  let totalSupMd = 0;
  let totalTablesIn = 0;
  let totalTablesAnki = 0;
  let totalPipeTablesMd = 0;

  for (const c of courses) {
    const code = fs.readFileSync(path.join(ROOT, c.file), "utf8");
    const sandbox = { window: {} };
    vm.runInNewContext(code, sandbox);
    const data = sandbox.window[c.key];
    assert.ok(data && Array.isArray(data.questions), `Loaded ${c.id} questions`);

    const fields = [];
    for (const q of data.questions) {
      for (const f of [q.groupPrompt, q.stem, q.stemEn, q.answer, q.answerEn, q.explanation, q.explanationEn]) {
        if (typeof f === "string" && f) fields.push(f);
      }
      if (q.options) {
        for (const v of Object.values(q.options)) if (typeof v === "string" && v) fields.push(v);
      }
      if (q.optionsEn) {
        for (const v of Object.values(q.optionsEn)) if (typeof v === "string" && v) fields.push(v);
      }
    }

    for (const raw of fields) {
      const subIn = (raw.match(/<sub\b[^>]*>/gi) || []).length;
      const supIn = (raw.match(/<sup\b[^>]*>/gi) || []).length;
      const tblIn = (raw.match(/<table\b[^>]*>/gi) || []).length;
      if (!subIn && !supIn && !tblIn) continue;

      totalSubIn += subIn;
      totalSupIn += supIn;
      totalTablesIn += tblIn;

      const anki = StudyExport.htmlToAnkiHtml(raw, { scientificMode: "html" });
      const md = StudyExport.htmlToMarkdown(raw, { scientificMode: "html" });

      const subAnki = (anki.match(/<sub>/g) || []).length;
      const supAnki = (anki.match(/<sup>/g) || []).length;
      const subMd = (md.match(/<sub>/g) || []).length;
      const supMd = (md.match(/<sup>/g) || []).length;
      const tblAnki = (anki.match(/<table>/g) || []).length;
      const pipeMd = (md.match(/^\| ---/gm) || []).length;

      assert.equal(subAnki, subIn, `${c.id}: Anki lost <sub> in ${raw.slice(0, 80)}`);
      assert.equal(supAnki, supIn, `${c.id}: Anki lost <sup> in ${raw.slice(0, 80)}`);
      assert.equal(subMd, subIn, `${c.id}: Markdown lost <sub> in ${raw.slice(0, 80)}`);
      assert.equal(supMd, supIn, `${c.id}: Markdown lost <sup> in ${raw.slice(0, 80)}`);
      assert.equal(tblAnki, tblIn, `${c.id}: Anki lost <table> in ${raw.slice(0, 80)}`);
      assert.equal(pipeMd, tblIn, `${c.id}: Markdown lost pipe table in ${raw.slice(0, 80)}`);
      assert.ok(!anki.includes("\t") && !anki.includes("\n"), `${c.id}: Anki field must be single-line & tab-free`);

      totalSubAnki += subAnki;
      totalSupAnki += supAnki;
      totalSubMd += subMd;
      totalSupMd += supMd;
      totalTablesAnki += tblAnki;
      totalPipeTablesMd += pipeMd;
    }
  }

  assert.equal(totalSubIn + totalSupIn, 2957, "Expected 2,957 total sub/sup pairs across 5 courses");
  assert.equal(totalSubAnki + totalSupAnki, 2957, "All 2,957 sub/sup pairs preserved in Anki TSV");
  assert.equal(totalSubMd + totalSupMd, 2957, "All 2,957 sub/sup pairs preserved in Markdown");
  assert.equal(totalTablesIn, 36, "Expected 36 total HTML tables across 5 courses");
  assert.equal(totalTablesAnki, 36, "All 36 HTML tables preserved in Anki TSV");
  assert.equal(totalPipeTablesMd, 36, "All 36 HTML tables converted to Markdown pipe tables");
}

// 5. Verify all 5 course HTML entry pages include the unified trigger, drawer, and study-export.js
{
  const pages = [
    "biochem.html",
    "histology/index.html",
    "immunology/index.html",
    "mayuan/index.html",
    "anatomy/index.html",
  ];
  for (const page of pages) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.ok(html.includes('id="btnOpenStudyExport"'), `${page} missing btnOpenStudyExport`);
    assert.ok(html.includes('id="studyExportDrawer"'), `${page} missing studyExportDrawer`);
    assert.ok(html.includes('id="studyExportBackdrop"'), `${page} missing studyExportBackdrop`);
    assert.ok(html.includes('id="btnClearNote"'), `${page} missing btnClearNote`);
    assert.ok(html.includes("study-export.js"), `${page} missing study-export.js`);
  }
}

console.log("OK: StudyExport DOM serializer (2,957 sub/sup pairs, 36 tables, raw inequalities, Anki headers, live filtering) and 5 course HTML entries verified");
