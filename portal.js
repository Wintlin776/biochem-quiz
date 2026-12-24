(function () {
  const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
  const STUDY_PREFS_KEY = "portal_study_prefs_v1";
  const DEFAULT_DAILY_GOAL = 50;
  const CLOUD_SUPPORTED = location.protocol === "http:" || location.protocol === "https:";
  const MICROSCOPY_BANKS = [
    { key: "light", storageKey: "histology-light-microscope-v1", total: 305, label: "光镜" },
    { key: "electron", storageKey: "histology-em-microscope-v1", total: 147, label: "电镜" }
  ];
  const COURSES = [
    { key: "biochem", pfx: "bio", shortLabel: "生化", memKey: "biochem_quiz_memory_v1", syncKey: "biochem_quiz_sync_cfg_v1", total: 2174, label: "生化与分子生物学", href: "biochem.html", quizHref: "biochem.html", api: "/api/sync" },
    { key: "histology", pfx: "histo", shortLabel: "组胚", memKey: "histology_quiz_memory_v1", syncKey: "histology_quiz_sync_cfg_v1", total: 1012, label: "组织学与胚胎学", href: "histology/subject.html", quizHref: "histology/index.html", api: "/histology/api/sync" },
    { key: "immunology", pfx: "immuno", shortLabel: "免疫", memKey: "immunology_quiz_memory_v1", syncKey: "immunology_quiz_sync_cfg_v1", total: 1785, label: "医学免疫学", href: location.protocol === "file:" ? "immunology/index.html" : "immunology/", quizHref: location.protocol === "file:" ? "immunology/index.html" : "immunology/", api: "/immunology/api/sync" },
    { key: "mayuan", pfx: "mayuan", shortLabel: "马原", memKey: "mayuan_quiz_memory_v1", syncKey: "mayuan_quiz_sync_cfg_v1", total: 326, label: "马克思主义基本原理", href: location.protocol === "file:" ? "mayuan/index.html" : "mayuan/", quizHref: location.protocol === "file:" ? "mayuan/index.html" : "mayuan/", api: "/mayuan/api/sync" },
    { key: "anatomy", pfx: "ana", shortLabel: "解剖", memKey: "anatomy_quiz_memory_v1", syncKey: "anatomy_quiz_sync_cfg_v1", total: 858, label: "人体解剖学（全英）", href: location.protocol === "file:" ? "anatomy/index.html" : "anatomy/", quizHref: location.protocol === "file:" ? "anatomy/index.html" : "anatomy/", api: "/anatomy/api/sync" }
  ];

  function readJson(k) {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function toLocalDateKey(input) {
    const d = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(d.getTime())) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseLocalDateMidnightsDiff(dateStr, nowDate) {
    if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const parts = dateStr.split("-").map(Number);
    const target = new Date(parts[0], parts[1] - 1, parts[2]);
    if (Number.isNaN(target.getTime())) return null;
    const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    return Math.round((target.getTime() - today.getTime()) / 86400000);
  }

  function readStudyPrefs() {
    const raw = readJson(STUDY_PREFS_KEY);
    const goalNum = raw && raw.dailyGoal !== undefined && raw.dailyGoal !== null ? Number(raw.dailyGoal) : NaN;
    const dailyGoal = Number.isFinite(goalNum) && goalNum > 0
      ? Math.max(5, Math.min(500, Math.round(goalNum)))
      : DEFAULT_DAILY_GOAL;
    const examDates = {};
    if (raw && raw.examDates && typeof raw.examDates === "object") {
      COURSES.forEach(c => {
        const v = raw.examDates[c.key];
        if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
          examDates[c.key] = v;
        }
      });
    }
    return { dailyGoal, examDates };
  }

  function saveStudyPrefs(prefs) {
    try {
      localStorage.setItem(STUDY_PREFS_KEY, JSON.stringify({
        dailyGoal: prefs.dailyGoal,
        examDates: prefs.examDates,
        updatedAt: Date.now()
      }));
    } catch (e) {}
  }

  function readMicroscopyStats() {
    const result = {
      light: { graded: 0, right: 0, wrong: 0, total: 305 },
      electron: { graded: 0, right: 0, wrong: 0, total: 147 },
      totalGraded: 0,
      totalRight: 0,
      totalWrong: 0,
      totalSlides: 452
    };
    MICROSCOPY_BANKS.forEach(bank => {
      const grades = readJson(bank.storageKey);
      let right = 0, wrong = 0;
      if (grades && typeof grades === "object") {
        Object.values(grades).forEach(v => {
          if (v === "right") right++;
          else if (v === "wrong") wrong++;
        });
      }
      const graded = right + wrong;
      result[bank.key] = { graded, right, wrong, total: bank.total };
      result.totalGraded += graded;
      result.totalRight += right;
      result.totalWrong += wrong;
    });
    return result;
  }

  function computeStats(mem, nowMs, todayKey, activeDays) {
    const recs = mem && mem.records && typeof mem.records === "object" ? mem.records : {};
    let done = 0, good = 0, bad = 0, due = 0, wrongBook = 0, bookmarks = 0, todayCount = 0, latestTs = 0;
    Object.values(recs).forEach(r => {
      if (!r || typeof r !== "object") return;
      const ts = Number(r.updatedAt || r.lastReviewedAt || 0) || 0;
      if (ts > latestTs) latestTs = ts;
      if (r.outOfScope || r.poop) return;
      if (r.bookmarked) bookmarks++;
      if (r.status && r.status !== "unseen") {
        done++;
        if (r.nextReviewAt > 0 && r.nextReviewAt <= nowMs) due++;
        const reviewTs = Number(r.lastReviewedAt || r.updatedAt || 0) || 0;
        if (reviewTs > 0) {
          const dayKey = toLocalDateKey(reviewTs);
          if (dayKey) {
            activeDays.add(dayKey);
            if (dayKey === todayKey) todayCount++;
          }
        }
      }
      if (r.status === "correct" || r.status === "mastered") good++;
      if (r.status === "wrong" || r.status === "unmastered") bad++;
      if ((r.status === "wrong" || r.status === "unmastered" || r.status === "fuzzy") && !r.wrongResolved) wrongBook++;
    });
    if (mem && Array.isArray(mem.examHistory)) {
      mem.examHistory.forEach(ex => {
        const exTs = Number(ex && ex.date) || 0;
        if (exTs > 0) {
          const dayKey = toLocalDateKey(exTs);
          if (dayKey) activeDays.add(dayKey);
          if (exTs > latestTs) latestTs = exTs;
        }
      });
    }
    const memTs = Math.max(latestTs, Number(mem && mem.sessionUpdatedAt) || 0, Number(mem && mem.updatedAt) || 0);
    return { done, good, bad, due, wrongBook, bookmarks, todayCount, latestTs: memTs };
  }

  function computeStreak(activeDays, nowDate) {
    let streak = 0;
    const cursor = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    if (!activeDays.has(toLocalDateKey(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (activeDays.has(toLocalDateKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
  }

  // Sync theme with saved quiz prefs
  const initialCourseMems = COURSES.map(c => readJson(c.memKey));
  const savedTheme = localStorage.getItem("portal_theme")
    || initialCourseMems.map(m => m && m.prefs && m.prefs.theme).find(Boolean)
    || "light";
  applyTheme(savedTheme);

  document.getElementById("btnPortalTheme").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem("portal_theme", next); } catch (e) {}
    COURSES.forEach(c => {
      const m = readJson(c.memKey);
      if (m && m.prefs && typeof m.prefs === "object") {
        m.prefs.theme = next;
        m.prefsUpdatedAt = Date.now();
        try { localStorage.setItem(c.memKey, JSON.stringify(m)); } catch (e) {}
      }
    });
  });

  // Set file://-safe course entry links
  document.getElementById("immunoEnterLink").href = COURSES[2].href;
  document.getElementById("mayuanEnterLink").href = COURSES[3].href;
  document.getElementById("anaEnterLink").href = COURSES[4].href;

  function formatExamBadgeText(daysLeft, remaining) {
    if (daysLeft < 0) return `考试已过 ${Math.abs(daysLeft)} 天`;
    if (daysLeft === 0) return remaining > 0 ? `今日考试 · 余 ${remaining} 题` : "今日考试 · 已刷完";
    if (remaining <= 0) return `距考试 ${daysLeft} 天 · 已刷完`;
    const pace = Math.ceil(remaining / daysLeft);
    return `距考试 ${daysLeft} 天 · 建议 ${pace} 题/天`;
  }

  function renderPortalDashboard() {
    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    const todayKey = toLocalDateKey(nowDate);
    const activeDays = new Set();
    const prefs = readStudyPrefs();
    const microStats = readMicroscopyStats();

    let totalDone = 0, totalGood = 0, totalBad = 0, totalDue = 0, totalWrong = 0, totalToday = 0;
    let resumeCourse = null;
    let topDueCourse = null;
    let topWrongCourse = null;
    const examEntries = [];

    COURSES.forEach(c => {
      const mem = readJson(c.memKey);
      const st = computeStats(mem, nowMs, todayKey, activeDays);
      const pct = c.total ? Math.round((st.done / c.total) * 100) : 0;
      const acc = (st.good + st.bad) > 0 ? Math.round((st.good / (st.good + st.bad)) * 100) + "%" : "—";
      const pfx = c.pfx;

      document.getElementById(pfx + "ProgressText").textContent =
        `已完成 ${st.done.toLocaleString()} / ${c.total.toLocaleString()}` + (acc !== "—" ? ` · 正确率 ${acc}` : "");
      document.getElementById(pfx + "ProgressPct").textContent = `${pct}%`;
      document.getElementById(pfx + "ProgressFill").style.width = `${pct}%`;

      const reviewPill = document.getElementById(pfx + "ReviewPill");
      reviewPill.href = c.quizHref + "?mode=review";
      reviewPill.textContent = `待复习 ${st.due} →`;
      reviewPill.classList.toggle("is-zero", st.due === 0);

      const wrongPill = document.getElementById(pfx + "WrongPill");
      wrongPill.href = c.quizHref + "?mode=wrong";
      wrongPill.textContent = `错题本 ${st.wrongBook} →`;
      wrongPill.classList.toggle("is-zero", st.wrongBook === 0);

      const bookmarkPill = document.getElementById(pfx + "BookmarkPill");
      bookmarkPill.href = c.quizHref + "?mode=bookmark";
      bookmarkPill.textContent = `收藏 ${st.bookmarks} →`;
      bookmarkPill.classList.toggle("is-zero", st.bookmarks === 0);

      // Exam countdown badge on course card
      const examBadge = document.getElementById(pfx + "ExamBadge");
      const dateStr = prefs.examDates[c.key] || "";
      const daysLeft = parseLocalDateMidnightsDiff(dateStr, nowDate);
      const courseTotalWithMicro = c.key === "histology" ? c.total + microStats.totalSlides : c.total;
      const courseDoneWithMicro = c.key === "histology" ? st.done + microStats.totalGraded : st.done;
      const remaining = Math.max(0, courseTotalWithMicro - courseDoneWithMicro);

      if (daysLeft !== null && examBadge) {
        examBadge.textContent = formatExamBadgeText(daysLeft, remaining);
        examBadge.classList.remove("hidden");
        examBadge.classList.toggle("is-urgent", daysLeft >= 0 && daysLeft <= 7);
        examBadge.classList.toggle("is-past", daysLeft < 0);
        examEntries.push({
          course: c,
          dateStr,
          daysLeft,
          remaining,
          pace: daysLeft > 0 && remaining > 0 ? Math.ceil(remaining / daysLeft) : 0
        });
      } else if (examBadge) {
        examBadge.classList.add("hidden");
        examBadge.classList.remove("is-urgent", "is-past");
      }

      totalDone += st.done;
      totalGood += st.good;
      totalBad += st.bad;
      totalDue += st.due;
      totalWrong += st.wrongBook;
      totalToday += st.todayCount;

      if (st.done > 0 && (!resumeCourse || st.latestTs > resumeCourse.ts)) {
        resumeCourse = { c, ts: st.latestTs };
      }
      if (st.due > 0 && (!topDueCourse || st.due > topDueCourse.count)) {
        topDueCourse = { c, count: st.due };
      }
      if (st.wrongBook > 0 && (!topWrongCourse || st.wrongBook > topWrongCourse.count)) {
        topWrongCourse = { c, count: st.wrongBook };
      }
    });

    // Update Histology microscopy inset row
    const microEl = document.getElementById("histoMicroText");
    if (microEl) {
      microEl.textContent = `标本识图：光镜 ${microStats.light.graded}/${microStats.light.total} · 电镜 ${microStats.electron.graded}/${microStats.electron.total}`;
      microEl.title = `光镜掌握 ${microStats.light.right} / 待巩固 ${microStats.light.wrong} · 电镜掌握 ${microStats.electron.right} / 待巩固 ${microStats.electron.wrong}`;
    }

    // Include 452 microscopy slides in portal lifetime totals
    const grandDone = totalDone + microStats.totalGraded;
    const grandTotal = COURSES.reduce((s, c) => s + c.total, 0) + microStats.totalSlides;
    const grandGood = totalGood + microStats.totalRight;
    const grandBad = totalBad + microStats.totalWrong;
    const grandAcc = (grandGood + grandBad) > 0 ? Math.round((grandGood / (grandGood + grandBad)) * 100) + "%" : "—";
    document.getElementById("hubLifetimeSummary").textContent =
      `全科总进度 ${grandDone.toLocaleString()} / ${grandTotal.toLocaleString()} · 正确率 ${grandAcc}`;

    // Update Daily Goal Zone
    const goalPct = prefs.dailyGoal > 0 ? Math.round((totalToday / prefs.dailyGoal) * 100) : 0;
    const goalReached = totalToday >= prefs.dailyGoal;
    document.getElementById("hubGoalCount").textContent = `${totalToday.toLocaleString()} / ${prefs.dailyGoal.toLocaleString()} 题`;
    const goalPctEl = document.getElementById("hubGoalPct");
    goalPctEl.textContent = `${goalPct}%`;
    goalPctEl.classList.toggle("is-done", goalReached);
    const goalFillEl = document.getElementById("hubGoalFill");
    goalFillEl.style.width = `${Math.min(100, goalPct)}%`;
    goalFillEl.classList.toggle("is-done", goalReached);

    // Update Streak & Todo Zone
    const streakDays = computeStreak(activeDays, nowDate);
    document.getElementById("hubStreakBadge").textContent = `连续学习 ${streakDays} 天`;
    document.getElementById("hubDueCount").textContent = `${totalDue.toLocaleString()} 题`;
    document.getElementById("hubWrongCount").textContent = `${totalWrong.toLocaleString()} 题`;

    const fallbackCourse = resumeCourse ? resumeCourse.c : COURSES[0];
    const dueTarget = topDueCourse ? topDueCourse.c : fallbackCourse;
    const wrongTarget = topWrongCourse ? topWrongCourse.c : fallbackCourse;
    document.getElementById("hubDueLink").href = dueTarget.quizHref + "?mode=review";
    document.getElementById("hubWrongLink").href = wrongTarget.quizHref + "?mode=wrong";

    // Update Exam Countdown Zone
    const examBody = document.getElementById("hubExamBody");
    examBody.replaceChildren();
    if (examEntries.length === 0) {
      const p = document.createElement("p");
      p.className = "hub-exam-empty";
      p.textContent = "尚未设置考试日期，设置后自动计算剩余天数与每日建议刷题量。";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hub-exam-empty-btn";
      btn.textContent = "设置考试日期 →";
      btn.addEventListener("click", e => openStudyPrefsModal(e.currentTarget, "examDate_biochem"));
      examBody.append(p, btn);
    } else {
      const upcoming = examEntries.filter(e => e.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft);
      const past = examEntries.filter(e => e.daysLeft < 0).sort((a, b) => b.daysLeft - a.daysLeft);
      const ordered = upcoming.concat(past);
      const nearest = upcoming[0] || null;
      if (nearest) {
        const nearestEl = document.createElement("div");
        nearestEl.className = "hub-exam-nearest";
        const strong = document.createElement("strong");
        strong.textContent = nearest.course.shortLabel;
        const paceStr = nearest.daysLeft === 0
          ? (nearest.remaining > 0 ? `今日考试 · 余 ${nearest.remaining} 题` : "今日考试 · 已刷完")
          : (nearest.remaining > 0 ? `距考试 ${nearest.daysLeft} 天 · 建议 ${nearest.pace} 题/天` : `距考试 ${nearest.daysLeft} 天 · 已刷完`);
        nearestEl.append("最近：", strong, " · ", paceStr);
        examBody.append(nearestEl);
      }
      const pillsWrap = document.createElement("div");
      pillsWrap.className = "hub-exam-pills";
      ordered.forEach(entry => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "hub-exam-pill" + (entry.daysLeft < 0 ? " is-past" : entry.daysLeft <= 7 ? " is-urgent" : "");
        if (entry.daysLeft < 0) {
          pill.textContent = `${entry.course.shortLabel} · 已过${Math.abs(entry.daysLeft)}天`;
        } else if (entry.daysLeft === 0) {
          pill.textContent = `${entry.course.shortLabel} · 今日`;
        } else {
          pill.textContent = `${entry.course.shortLabel} · ${entry.daysLeft}天`;
        }
        pill.title = `${entry.course.label}（${entry.dateStr}）：${formatExamBadgeText(entry.daysLeft, entry.remaining)}`;
        pill.addEventListener("click", e => openStudyPrefsModal(e.currentTarget, "examDate_" + entry.course.key));
        pillsWrap.append(pill);
      });
      examBody.append(pillsWrap);
    }

    // Update Resume Primary Button
    const resumeBtn = document.getElementById("resumePrimaryBtn");
    const resumeLabel = document.getElementById("resumePrimaryLabel");
    if (resumeCourse) {
      resumeBtn.href = resumeCourse.c.quizHref;
      resumeLabel.textContent = `继续上次学习 · ${resumeCourse.c.label}`;
    } else {
      resumeBtn.href = COURSES[0].quizHref;
      resumeLabel.textContent = `开始刷题 · ${COURSES[0].label}`;
    }
  }

  // Study Prefs Modal logic
  const prefsModal = document.getElementById("studyPrefsModal");
  const prefsForm = document.getElementById("studyPrefsForm");
  const dailyGoalInput = document.getElementById("dailyGoalInput");
  const presetBtns = Array.from(prefsForm.querySelectorAll(".goal-preset-btn"));

  function syncGoalPresetButtons() {
    const val = Number(dailyGoalInput.value);
    presetBtns.forEach(btn => {
      btn.classList.toggle("is-active", Number(btn.dataset.goal) === val);
    });
  }

  function openStudyPrefsModal(trigger, focusId) {
    const prefs = readStudyPrefs();
    dailyGoalInput.value = String(prefs.dailyGoal);
    syncGoalPresetButtons();
    COURSES.forEach(c => {
      const input = document.getElementById("examDate_" + c.key);
      if (input) input.value = prefs.examDates[c.key] || "";
    });
    const targetFocus = focusId ? document.getElementById(focusId) : dailyGoalInput;
    window.FocusManager.openModalDialog(
      prefsModal,
      trigger instanceof HTMLElement ? trigger : document.activeElement,
      targetFocus || dailyGoalInput
    );
  }

  function closeStudyPrefsModal() {
    window.FocusManager.closeModalDialog(prefsModal);
  }

  document.getElementById("btnEditGoal").addEventListener("click", e => openStudyPrefsModal(e.currentTarget, "dailyGoalInput"));
  document.getElementById("btnEditExamDates").addEventListener("click", e => openStudyPrefsModal(e.currentTarget, "examDate_biochem"));
  document.getElementById("btnCloseStudyPrefs").addEventListener("click", closeStudyPrefsModal);
  document.getElementById("btnCancelStudyPrefs").addEventListener("click", closeStudyPrefsModal);

  COURSES.forEach(c => {
    const badge = document.getElementById(c.pfx + "ExamBadge");
    if (badge) {
      badge.addEventListener("click", e => openStudyPrefsModal(e.currentTarget, "examDate_" + c.key));
    }
  });

  presetBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      dailyGoalInput.value = btn.dataset.goal;
      syncGoalPresetButtons();
    });
  });
  dailyGoalInput.addEventListener("input", syncGoalPresetButtons);

  prefsForm.querySelectorAll(".exam-date-clear").forEach(btn => {
    btn.addEventListener("click", () => {
      const input = document.getElementById("examDate_" + btn.dataset.clearCourse);
      if (input) {
        input.value = "";
        input.focus();
      }
    });
  });

  prefsForm.addEventListener("submit", e => {
    e.preventDefault();
    const rawGoal = Number(dailyGoalInput.value);
    const dailyGoal = Number.isFinite(rawGoal)
      ? Math.max(5, Math.min(500, Math.round(rawGoal)))
      : DEFAULT_DAILY_GOAL;
    const examDates = {};
    COURSES.forEach(c => {
      const input = document.getElementById("examDate_" + c.key);
      const v = input ? input.value.trim() : "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        examDates[c.key] = v;
      }
    });
    saveStudyPrefs({ dailyGoal, examDates });
    closeStudyPrefsModal();
    renderPortalDashboard();
  });

  renderPortalDashboard();

  function readLegacyKey(cfgKey) {
    const p = readJson(cfgKey);
    const k = p && typeof p.key === "string" ? p.key.trim() : "";
    return k.length >= 6 ? k : "";
  }

  function resolveSharedKey() {
    try {
      const raw = localStorage.getItem(SHARED_SYNC_KEY);
      if (raw !== null) return raw.trim();
      const found = COURSES.map(c => readLegacyKey(c.syncKey)).find(Boolean);
      if (found) {
        localStorage.setItem(SHARED_SYNC_KEY, found);
        return found;
      }
    } catch (e) {}
    return "";
  }

  function applySharedKeyToCourseCfgs(key) {
    COURSES.forEach(c => {
      const p = readJson(c.syncKey) || {};
      if (!key) {
        if (p.key) {
          try { localStorage.setItem(c.syncKey, JSON.stringify({ key: "", lastSyncedAt: 0 })); } catch (e) {}
        }
        return;
      }
      if ((p.key || "") !== key) {
        try {
          localStorage.setItem(c.syncKey, JSON.stringify({
            key,
            lastSyncedAt: 0,
            replace: false,
            baseRev: 0,
            pending: true
          }));
        } catch (e) {}
      }
    });
  }

  function refreshSyncIndicators(key) {
    const active = key.length >= 6;
    const btn = document.getElementById("btnPortalSync");
    btn.setAttribute("data-state", active ? "synced" : "idle");
    btn.title = active ? "统一云同步口令（已开启 · 全部科目共用）" : "统一云同步口令（未开启）";
    document.getElementById("portalSyncBtnLabel").textContent = active ? "云同步 · 已开启" : "云同步口令";
    document.getElementById("btnPortalSyncSave").textContent = active ? "更换口令并校验" : "开启并校验";
    document.getElementById("btnPortalSyncDisconnect").classList.toggle("hidden", !active);
    COURSES.forEach(c => {
      const pill = document.getElementById(c.pfx + "SyncPill");
      if (!pill) return;
      pill.classList.toggle("on", active);
      pill.querySelector("span").textContent = active ? "已开启云同步" : "未开启同步";
    });
  }

  function setSyncStatus(text, tone) {
    const el = document.getElementById("portalSyncStatus");
    el.textContent = text;
    el.className = "sync-status-text" + (tone ? " " + tone : "");
  }

  function generateSyncKey() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    let out = "";
    for (let i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
    return out.slice(0, 4) + "-" + out.slice(4, 8) + "-" + out.slice(8, 12);
  }

  let activeSharedKey = resolveSharedKey();
  if (activeSharedKey.length >= 6) {
    applySharedKeyToCourseCfgs(activeSharedKey);
  }
  refreshSyncIndicators(activeSharedKey);

  const modal = document.getElementById("portalSyncModal");
  const keyInput = document.getElementById("portalSyncInput");

  function openSyncModal(trigger) {
    activeSharedKey = resolveSharedKey();
    refreshSyncIndicators(activeSharedKey);
    keyInput.value = activeSharedKey;
    keyInput.type = "password";
    if (activeSharedKey.length >= 6) {
      setSyncStatus("当前状态：已开启全部科目共用口令，进入任一题库后会自动合并云端进度。", "good");
    } else {
      setSyncStatus("当前状态：未开启云同步（仅保存在本机浏览器）", "");
    }
    window.FocusManager.openModalDialog(
      modal,
      trigger instanceof HTMLElement ? trigger : document.activeElement,
      keyInput
    );
  }

  function closeSyncModal() {
    window.FocusManager.closeModalDialog(modal);
  }

  document.getElementById("btnPortalSync").addEventListener("click", e => openSyncModal(e.currentTarget));
  COURSES.forEach(c => {
    const pill = document.getElementById(c.pfx + "SyncPill");
    if (pill) pill.addEventListener("click", e => openSyncModal(e.currentTarget));
  });
  document.getElementById("btnClosePortalSync").addEventListener("click", closeSyncModal);
  if (new URLSearchParams(location.search).get("sync") === "1") {
    openSyncModal(document.getElementById("btnPortalSync"));
    if (location.protocol !== "file:") {
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
    }
  }

  document.getElementById("btnPortalSyncVis").addEventListener("click", () => {
    keyInput.type = keyInput.type === "password" ? "text" : "password";
  });

  document.getElementById("btnPortalSyncGen").addEventListener("click", () => {
    keyInput.type = "text";
    keyInput.value = generateSyncKey();
    keyInput.focus();
    keyInput.select();
    setSyncStatus("已生成随机口令，请点击「开启并校验」并妥善保存。", "mid");
  });

  document.getElementById("btnPortalSyncSave").addEventListener("click", async () => {
    const saveBtn = document.getElementById("btnPortalSyncSave");
    const key = (keyInput.value || "").trim();
    if (key.length < 6 || key.length > 128) {
      setSyncStatus("口令长度需在 6～128 个字符之间。", "bad");
      return;
    }

    if (!CLOUD_SUPPORTED) {
      try { localStorage.setItem(SHARED_SYNC_KEY, key); } catch (e) {}
      activeSharedKey = key;
      applySharedKeyToCourseCfgs(key);
      refreshSyncIndicators(key);
      setSyncStatus("已保存统一口令（本地 file:// 预览不请求云端，线上部署后自动生效）。", "good");
      return;
    }

    saveBtn.disabled = true;
    setSyncStatus("正在向 Cloudflare D1 校验口令…", "mid");
    try {
      const checks = await Promise.all(COURSES.map(async c => {
        const res = await fetch(c.api, {
          method: "GET",
          headers: { "X-Sync-Key": key },
          cache: "no-store"
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || (c.label + " HTTP " + res.status));
        }
        const json = await res.json();
        const count = json && json.data && json.data.records ? Object.keys(json.data.records).length : 0;
        return c.label.split("与")[0] + "云端 " + count + " 题";
      }));
      try { localStorage.setItem(SHARED_SYNC_KEY, key); } catch (e) {}
      activeSharedKey = key;
      applySharedKeyToCourseCfgs(key);
      refreshSyncIndicators(key);
      setSyncStatus("校验通过，已开启全部科目同步（" + checks.join(" · ") + "）。进入题库后自动合并。", "good");
      checkAdminBadge(key);
    } catch (err) {
      setSyncStatus("未保存口令：" + (err && err.message ? err.message : "网络异常，请稍后重试"), "bad");
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById("btnPortalSyncDisconnect").addEventListener("click", () => {
    if (!window.confirm("确定断开当前设备的云同步吗？（生化、组胚、免疫与马原共用同一口令，断开后四科在本机均停止同步，本地与云端已保存的进度都不会被删除）")) return;
    try { localStorage.setItem(SHARED_SYNC_KEY, ""); } catch (e) {}
    activeSharedKey = "";
    applySharedKeyToCourseCfgs("");
    keyInput.value = "";
    refreshSyncIndicators("");
    document.getElementById("btnPortalAdmin").classList.add("hidden");
    setSyncStatus("已断开全部科目云同步（本地与云端记录均已保留）。", "");
  });

  async function checkAdminBadge(key) {
    const badge = document.getElementById("btnPortalAdmin");
    if (!badge) return;
    if (!CLOUD_SUPPORTED || !key || key.length < 6) {
      badge.classList.add("hidden");
      return;
    }
    try {
      const res = await fetch("/api/admin?ping=1", {
        method: "GET",
        headers: { "X-Sync-Key": key },
        cache: "no-store"
      });
      if (res.ok) badge.classList.remove("hidden");
      else badge.classList.add("hidden");
    } catch {
      badge.classList.add("hidden");
    }
  }
  if (activeSharedKey) checkAdminBadge(activeSharedKey);

  document.getElementById("btnApplyGen").addEventListener("click", () => {
    const input = document.getElementById("applyKeyInput");
    input.value = generateSyncKey();
    input.focus();
    input.select();
  });

  document.getElementById("btnApplySubmit").addEventListener("click", async () => {
    const btn = document.getElementById("btnApplySubmit");
    const statusEl = document.getElementById("applyStatusText");
    const showApplyMsg = (msg, cls) => {
      statusEl.textContent = msg;
      statusEl.className = "sync-status-text" + (cls ? " " + cls : "");
      statusEl.classList.remove("hidden");
    };
    if (!CLOUD_SUPPORTED) {
      showApplyMsg("仅在线上 Cloudflare 站点支持提交口令申请。", "bad");
      return;
    }
    const label = (document.getElementById("applyLabelInput").value || "").trim();
    const passphrase = (document.getElementById("applyKeyInput").value || "").trim();
    if (!label) {
      showApplyMsg("请填写你的昵称或备注。", "bad");
      return;
    }
    if (passphrase.length < 6) {
      showApplyMsg("口令长度需在 6～128 个字符之间。", "bad");
      return;
    }
    btn.disabled = true;
    showApplyMsg("正在提交申请…", "mid");
    try {
      const res = await fetch("/api/passphrase-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, passphrase }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showApplyMsg(data.error || ("申请失败（HTTP " + res.status + "）"), "bad");
        return;
      }
      showApplyMsg((data.message || "申请已提交") + "（请记好你填写的口令，批准后在上方输入即可开启同步）", "good");
    } catch {
      showApplyMsg("网络异常，请稍后重试。", "bad");
    } finally {
      btn.disabled = false;
    }
  });

  const WATCHED_STORAGE_KEYS = new Set([
    STUDY_PREFS_KEY,
    ...COURSES.map(c => c.memKey),
    ...MICROSCOPY_BANKS.map(b => b.storageKey)
  ]);

  window.addEventListener("storage", e => {
    if (e.key === SHARED_SYNC_KEY) {
      activeSharedKey = (e.newValue || "").trim();
      refreshSyncIndicators(activeSharedKey);
      return;
    }
    if (!e.key || WATCHED_STORAGE_KEYS.has(e.key)) {
      renderPortalDashboard();
    }
  });

  async function loadCourseReactions() {
    if (!CLOUD_SUPPORTED) return;
    try {
      const res = await fetch("/api/reactions", { method: "GET", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const map = data && data.courses && typeof data.courses === "object" ? data.courses : {};
      COURSES.forEach(c => {
        const entry = map[c.key] || {};
        const downEl = document.getElementById(c.pfx + "VentDown");
        const poopEl = document.getElementById(c.pfx + "VentPoop");
        if (downEl) downEl.textContent = Math.max(0, Number(entry.thumbsDown) || 0).toLocaleString();
        if (poopEl) poopEl.textContent = Math.max(0, Number(entry.poop) || 0).toLocaleString();
      });
    } catch {}
  }
  loadCourseReactions();
  window.addEventListener("pageshow", () => {
    renderPortalDashboard();
    loadCourseReactions();
  });

  // Intent prefetch: warm tiny manifest.json (~1.5 KB br) when hovering/touching a course entry
  if (CLOUD_SUPPORTED) {
    const prefetched = new Set();
    const prefetchManifest = href => {
      const base = href.endsWith("/") ? href : href.replace(/[^/]*$/, "");
      const url = (base || "./") + "data/manifest.json";
      if (prefetched.has(url)) return;
      prefetched.add(url);
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.as = "fetch";
      link.href = url;
      document.head.appendChild(link);
    };
    ["bioEnterLink", "immunoEnterLink", "mayuanEnterLink", "anaEnterLink", "resumePrimaryBtn"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const go = () => prefetchManifest(el.getAttribute("href") || "");
      el.addEventListener("pointerenter", go, { once: true, passive: true });
      el.addEventListener("touchstart", go, { once: true, passive: true });
    });
  }
})();
