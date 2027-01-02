#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const courseConfigCode = readFileSync(new URL("course-config.js", ROOT), "utf8");
const forumPageCode = readFileSync(new URL("forum-page.js", ROOT), "utf8");
const forumHtml = readFileSync(new URL("forum.html", ROOT), "utf8");

// 1. Static HTML invariants for forum.html
assert.ok(forumHtml.includes('data-theme="dark"'), "forum.html must default to dark theme");
assert.ok(forumHtml.includes('<link rel="stylesheet" href="shared.css"'), "forum.html must load shared.css");
assert.ok(forumHtml.includes('<link rel="stylesheet" href="forum.css"'), "forum.html must load forum.css");
assert.ok(forumHtml.includes('data-theme-picker="icon"'), "forum.html must include theme picker");
assert.ok(forumHtml.includes('<script defer src="holiday-gate.js"></script>'), "forum.html must defer holiday-gate.js");

// Every inline <svg> in forum.html must have aria-hidden="true"
for (const match of forumHtml.matchAll(/<svg\b([^>]*)>/gi)) {
  assert.ok(/aria-hidden="true"/i.test(match[1]), `SVG missing aria-hidden="true": ${match[0]}`);
}

// 2. Controller logic tests in VM sandbox
function createSandbox(search = "") {
  const historyCalls = [];
  const location = {
    protocol: "https:",
    pathname: "/forum.html",
    search,
    href: "https://quiz.test/forum.html" + search,
  };
  const windowObj = {
    location,
    URLSearchParams,
    history: {
      pushState(state, title, url) {
        historyCalls.push({ op: "push", url });
        const parsed = new URL(url, "https://quiz.test");
        location.pathname = parsed.pathname;
        location.search = parsed.search;
      },
      replaceState(state, title, url) {
        historyCalls.push({ op: "replace", url });
        const parsed = new URL(url, "https://quiz.test");
        location.pathname = parsed.pathname;
        location.search = parsed.search;
      },
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    addEventListener: () => {},
    scrollTo: () => {},
  };
  const ctx = vm.createContext({
    window: windowObj,
    document: { getElementById: () => null },
    location,
    history: windowObj.history,
    localStorage: windowObj.localStorage,
    URLSearchParams,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    fetch: async () => ({ ok: false }),
  });
  vm.runInContext(courseConfigCode, ctx);
  vm.runInContext(forumPageCode, ctx);
  return { ctx, windowObj, historyCalls };
}

// URL state parsing & building
{
  const { windowObj } = createSandbox();
  const ctrl = windowObj.QuizForumPage.createForumController();

  assert.deepEqual({ ...ctrl.parseUrlState("") }, { board: "all", threadKey: null });
  assert.deepEqual({ ...ctrl.parseUrlState("?board=biochem") }, { board: "biochem", threadKey: null });
  assert.deepEqual({ ...ctrl.parseUrlState("?course=immunology") }, { board: "immunology", threadKey: null });
  assert.deepEqual({ ...ctrl.parseUrlState("?board=unknown") }, { board: "all", threadKey: null });

  const subjectThread = ctrl.parseUrlState("?board=anatomy&thread=ch01-a1-001");
  assert.equal(subjectThread.board, "anatomy");
  assert.equal(subjectThread.threadKey.course, "anatomy");
  assert.equal(subjectThread.threadKey.question, "ch01-a1-001");

  const generalThread = ctrl.parseUrlState("?course=histology&thread=ch02-01");
  assert.equal(generalThread.board, "histology");
  assert.equal(generalThread.threadKey.course, "histology");
  assert.equal(generalThread.threadKey.question, "ch02-01");

  const explicitAllThread = ctrl.parseUrlState("?board=all&course=mayuan&thread=ch01-01");
  assert.equal(explicitAllThread.board, "all");
  assert.equal(explicitAllThread.threadKey.course, "mayuan");
  assert.equal(explicitAllThread.threadKey.question, "ch01-01");

  assert.equal(ctrl.buildUrl("all", null), "/forum.html");
  assert.equal(ctrl.buildUrl("biochem", null), "/forum.html?board=biochem");
  assert.equal(ctrl.buildUrl("biochem", { course: "biochem", question: "q1" }), "/forum.html?board=biochem&thread=q1");
  assert.equal(ctrl.buildUrl("all", { course: "mayuan", question: "q2" }), "/forum.html?course=mayuan&thread=q2");
}

// Filtering, sorting, and board switching
{
  const { windowObj, historyCalls } = createSandbox();
  const ctrl = windowObj.QuizForumPage.createForumController();
  ctrl.state.items = [
    { course: "biochem", question: "ch01-term-001", chapter: 1, votes: 2, resolved: 0, voted: 0, quality: 1, scope: 0, commentCount: 5, createdAt: 1000, lastActivityAt: 5000 },
    { course: "biochem", question: "ch02-a1-003", chapter: 2, votes: 5, resolved: 1, voted: 1, quality: 0, scope: 1, commentCount: 2, createdAt: 2000, lastActivityAt: 6000 },
    { course: "immunology", question: "ch03-a1-009", chapter: 3, votes: 4, resolved: 0, voted: 0, quality: 1, scope: 1, commentCount: 1, createdAt: 3000, lastActivityAt: 4000 },
    { course: "mayuan", question: "ch01-a1-001", chapter: 1, votes: 1, resolved: 0, voted: 0, quality: 0, scope: 1, commentCount: 9, createdAt: 4000, lastActivityAt: 7000 },
  ];

  // General board: all 4 items, active sorted by lastActivityAt desc before resolved
  let list = [...ctrl.getFilteredItems()].map(x => `${x.course}:${x.question}`);
  assert.deepEqual(list, [
    "mayuan:ch01-a1-001",
    "biochem:ch01-term-001",
    "immunology:ch03-a1-009",
    "biochem:ch02-a1-003",
  ]);

  // Sort by votes
  ctrl.state.sort = "votes";
  list = [...ctrl.getFilteredItems()].map(x => x.votes);
  assert.deepEqual(list, [5, 4, 2, 1]);

  // Sort by comments
  ctrl.state.sort = "comments";
  list = [...ctrl.getFilteredItems()].map(x => x.commentCount);
  assert.deepEqual(list, [9, 5, 2, 1]);

  // Filter by status = resolved
  ctrl.state.sort = "recent";
  ctrl.state.statusFilter = "resolved";
  list = [...ctrl.getFilteredItems()].map(x => x.question);
  assert.deepEqual(list, ["ch02-a1-003"]);

  // Filter by reason = quality
  ctrl.state.statusFilter = "all";
  ctrl.state.reasonFilter = "quality";
  list = [...ctrl.getFilteredItems()].map(x => x.course);
  assert.deepEqual(list, ["biochem", "immunology"]);

  // Switch to individual subject board (biochem)
  ctrl.state.reasonFilter = "all";
  ctrl.selectBoard("biochem", true);
  assert.equal(ctrl.state.board, "biochem");
  assert.equal(historyCalls.at(-1).url, "/forum.html?board=biochem");
  list = [...ctrl.getFilteredItems()].map(x => x.question);
  assert.deepEqual(list, ["ch01-term-001", "ch02-a1-003"]);

  // Search by question ID / chapter
  ctrl.state.search = "ch02";
  list = [...ctrl.getFilteredItems()].map(x => x.question);
  assert.deepEqual(list, ["ch02-a1-003"]);

  // Open thread updates URL
  ctrl.openThread("biochem", "ch01-term-001", true);
  assert.equal(ctrl.state.threadKey.question, "ch01-term-001");
  assert.equal(historyCalls.at(-1).url, "/forum.html?board=biochem&thread=ch01-term-001");
}

console.log("OK: forum-page.js URL state, board switching, filtering, sorting, and forum.html static checks passed");
