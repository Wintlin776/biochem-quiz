(() => {
  const IMAGE_ROOT =
    "https://raw.githubusercontent.com/Wintlin776/biochem-quiz/99b2d1fa9e7704e3338b58a78db89fe6c4ef704b";
  const $ = (id) => document.getElementById(id);
  const paramType = new URLSearchParams(location.search).get("type");
  const pageType =
    document.documentElement?.dataset?.microscopyType === "electron" ||
    /(?:^|\/)electron(?:\.html)?$/i.test(String(location.pathname || ""))
      ? "electron"
      : "light";
  const type =
    paramType === "electron" || paramType === "light" ? paramType : pageType;
  const title = type === "electron" ? "电镜" : "光镜";
  document.title = "标本识图 · " + title;
  $(type + "-tab").setAttribute("aria-current", "page");

  function launchMicroscopy() {
    if (window.MicroscopyBank && type === pageType) {
      start(window.MicroscopyBank);
    } else {
      const data = document.createElement("script");
      data.src = type + ".js";
      data.onload = () => start(window.MicroscopyBank);
      data.onerror = () => {
        $("bank-status").textContent = "题库加载失败，请刷新页面重试。";
      };
      document.head.append(data);
    }
  }

  if (
    window.QuizAccessGate &&
    typeof window.QuizAccessGate.isUnlocked === "function" &&
    !window.QuizAccessGate.isUnlocked()
  ) {
    window.QuizAccessGate.whenUnlocked().then(launchMicroscopy);
  } else {
    launchMicroscopy();
  }

  function loadImage(holder, img, url, onLoaded) {
    const inQuestion = holder === $("photo");
    holder.setAttribute("data-loading", "");
    if (inQuestion) {
      $("stage").disabled = true;
      $("image-status").textContent = "正在加载标本图片…";
      $("retry-image").hidden = true;
    }
    img.onload = () => {
      if (!holder.contains(img)) return;
      holder.removeAttribute("data-loading");
      if (inQuestion) {
        $("stage").disabled = false;
        $("image-status").textContent = "";
        if (onLoaded) onLoaded();
      }
    };
    img.onerror = () => {
      if (!holder.contains(img) || !inQuestion) return;
      $("image-status").textContent = "无法加载标本图片。";
      $("retry-image").hidden = false;
    };
    img.src = url;
  }

  function start(bank) {
    const ns = "http://www.w3.org/2000/svg";
    const localKey =
      type === "electron"
        ? "histology-em-microscope-v1"
        : "histology-light-microscope-v1";
    let grades = {};
    try {
      grades = JSON.parse(localStorage.getItem(localKey) || "{}") || {};
    } catch {}
    const views = new Map();
    let pool = [],
      position = 0,
      chapter = "all",
      mode = "ordered",
      current = null;
    function save() {
      try {
        localStorage.setItem(localKey, JSON.stringify(grades));
      } catch {}
    }
    function view() {
      if (!views.has(current.id))
        views.set(current.id, { answer: "", open: false });
      return views.get(current.id);
    }
    function makeSvg(tag, attributes) {
      const element = document.createElementNS(ns, tag);
      for (const [name, value] of Object.entries(attributes))
        element.setAttribute(name, value);
      return element;
    }
    function segmentDistance(p, a, b) {
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const length = dx * dx + dy * dy;
      if (!length) return Math.hypot(p[0] - a[0], p[1] - a[1]);
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length),
      );
      return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    }
    const PREFETCH_AHEAD = 2;
    const prefetchedUrls = new Set();
    const inflightPrefetches = new Set();
    function imageUrlFor(card) {
      return IMAGE_ROOT + "/" + type + "/" + card.id + ".jpg";
    }
    function shouldPrefetch() {
      if (typeof Image !== "function") return false;
      const conn =
        typeof navigator !== "undefined" ? navigator.connection : null;
      return !(conn && conn.saveData);
    }
    function prefetchUpcoming() {
      if (!shouldPrefetch()) return;
      for (let offset = 1; offset <= PREFETCH_AHEAD; offset++) {
        const upcoming = pool[position + offset];
        if (!upcoming) break;
        const url = imageUrlFor(upcoming);
        if (prefetchedUrls.has(url)) continue;
        prefetchedUrls.add(url);
        const preload = new Image();
        preload.decoding = "async";
        preload.fetchPriority = "low";
        inflightPrefetches.add(preload);
        const release = () => inflightPrefetches.delete(preload);
        preload.onload = release;
        preload.onerror = release;
        preload.src = url;
      }
    }
    const INTERACTIVE_SHORTCUT_GUARD = [
      "input",
      "select",
      "textarea",
      '[contenteditable]:not([contenteditable="false"])',
      "a[href]",
      "area[href]",
      "summary",
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[role="option"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="slider"]',
      '[role="textbox"]',
      '[role="combobox"]',
      '[role="listbox"]',
      '[role="spinbutton"]',
    ].join(",");
    function getStructureLabels(card) {
      return Array.isArray(card?.m)
        ? card.m.map(([, , label]) => label).filter(Boolean)
        : [];
    }
    function buildImageAlt(card) {
      const chapterName = bank.chapters[card.c] || "";
      const markerCount = Array.isArray(card.m) ? card.m.length : 0;
      const positionText =
        pool.length > 0
          ? "第 " + (position + 1) + " / " + pool.length + " 题"
          : "";
      const parts = [
        title + "照片",
        chapterName,
        positionText,
        "共 " + markerCount + " 处标记",
      ].filter(Boolean);
      if (view().open) {
        const labels = getStructureLabels(card);
        parts.push(
          labels.length ? "已显示标记结构：" + labels.join("、") : "已显示答案",
        );
      } else {
        parts.push("请辨认图中标记");
      }
      return parts.join("，");
    }
    function draw(holder, card) {
      const imageUrl = imageUrlFor(card);
      let img = holder.querySelector("img");
      const needsImage = !img || img.src !== imageUrl;
      if (needsImage) {
        img = document.createElement("img");
        img.width = card.w;
        img.height = card.h;
        img.fetchPriority = "high";
        img.decoding = "async";
      }
      img.alt = buildImageAlt(card);
      for (const overlay of holder.querySelectorAll(".conceal, svg"))
        overlay.remove();
      const [w, h] = [card.w, card.h];
      holder.style.setProperty("--ratio", w / h);
      if (needsImage) {
        holder.replaceChildren(img);
        loadImage(
          holder,
          img,
          imageUrl,
          holder === $("photo") ? prefetchUpcoming : null,
        );
      }
      if (!view().open) {
        for (const [x, y, width, height] of card.mask || []) {
          const cover = document.createElement("span");
          cover.className = "conceal";
          cover.setAttribute("aria-hidden", "true");
          Object.assign(cover.style, {
            left: x + "%",
            top: y + "%",
            width: width + "%",
            height: height + "%",
          });
          holder.append(cover);
        }
      }
      if (card.native) return;
      const svg = makeSvg("svg", {
        viewBox: "0 0 " + w + " " + h,
        "aria-hidden": "true",
      });
      const scale = Math.min(w, h) / 100;
      const pointsInImage = card.m.map(([x, y]) => [
        (x * w) / 100,
        (y * h) / 100,
      ]);
      const directions = [135, 45, 225, 315, 90, 180, 0, 270];
      const tails = [];
      for (const [i, point] of pointsInImage.entries()) {
        const [px, py] = point;
        let best = null;
        for (const [rank, degrees] of directions.entries()) {
          const theta = (degrees * Math.PI) / 180;
          const tail = [
            px + Math.cos(theta) * scale * 19,
            py + Math.sin(theta) * scale * 19,
          ];
          const [tx, ty] = tail;
          if (
            tx < 6 * scale ||
            ty < 6 * scale ||
            tx > w - 6 * scale ||
            ty > h - 6 * scale
          )
            continue;
          const crowding = pointsInImage.reduce(
            (total, p, j) =>
              total +
              (i === j
                ? 0
                : Math.max(0, 9 * scale - segmentDistance(p, tail, point))),
            0,
          );
          const crossings = tails.reduce((total, previous, j) => {
            const midpoint = [
              (previous[0] + pointsInImage[j][0]) / 2,
              (previous[1] + pointsInImage[j][1]) / 2,
            ];
            return (
              total +
              Math.max(0, 8 * scale - segmentDistance(midpoint, tail, point)) +
              Math.max(0, 11 * scale - segmentDistance(previous, tail, point))
            );
          }, 0);
          const score = crowding + crossings + rank * 0.08 * scale;
          if (!best || score < best.score) best = { tail, score };
        }
        const tail = best?.tail || [w / 2, h / 2];
        tails.push(tail);
        const [sx, sy] = tail;
        const angle = Math.atan2(py - sy, px - sx);
        const tip = scale * 4.6;
        const endX = px - tip * Math.cos(angle),
          endY = py - tip * Math.sin(angle);
        const sideX = scale * 2.8 * Math.sin(angle),
          sideY = scale * 2.8 * Math.cos(angle);
        const points =
          px +
          "," +
          py +
          " " +
          (endX + sideX) +
          "," +
          (endY - sideY) +
          " " +
          (endX - sideX) +
          "," +
          (endY + sideY);
        const line = {
          x1: sx,
          y1: sy,
          x2: endX,
          y2: endY,
          "stroke-linecap": "round",
        };
        svg.append(
          makeSvg("line", {
            ...line,
            stroke: "#221923",
            "stroke-width": 2.4 * scale,
          }),
        );
        svg.append(
          makeSvg("line", {
            ...line,
            stroke: "#fff4a0",
            "stroke-width": 1.2 * scale,
          }),
        );
        svg.append(
          makeSvg("polygon", {
            points,
            fill: "#fff4a0",
            stroke: "#221923",
            "stroke-width": 0.65 * scale,
          }),
        );
        svg.append(
          makeSvg("circle", {
            cx: sx,
            cy: sy,
            r: 3.8 * scale,
            fill: "#23202a",
            stroke: "#fff4a0",
            "stroke-width": 0.8 * scale,
          }),
        );
        const label = makeSvg("text", {
          x: sx,
          y: sy,
          fill: "#fff4a0",
          "font-size": 5 * scale,
          "font-weight": 700,
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        label.textContent = i + 1;
        svg.append(label);
      }
      holder.append(svg);
    }
    function updateAnswer() {
      const state = view();
      $("answer").hidden = !state.open;
      $("reveal").textContent = state.open ? "收起答案" : "显示答案";
      $("reveal").setAttribute("aria-expanded", state.open);
      $("results").replaceChildren();
      $("meaning").textContent = "";
      $("source").textContent = "";
      if (state.open) {
        current.m.forEach(([, , label, english, cue]) => {
          const li = document.createElement("li"),
            n = document.createElement("span");
          const en = document.createElement("small");
          en.lang = "en";
          en.textContent = english;
          const zh = document.createElement("strong");
          zh.textContent = label;
          n.textContent = cue;
          li.append(n, zh, en);
          $("results").append(li);
        });
        $("meaning").textContent = current.d;
        $("meaning").hidden = !current.d;
        const atlas = current.p
          ? " · " + title + "图谱第 " + current.p + " 页"
          : "";
        const page = current.sp
          ? " · " +
            (current.src.endsWith(".ppt") ? "幻灯片 " : "第 ") +
            current.sp +
            (current.src.endsWith(".ppt") ? "" : " 页")
          : "";
        $("source").textContent = current.src + page + atlas;
      }
      $("right").setAttribute("aria-pressed", grades[current.id] === "right");
      $("wrong").setAttribute("aria-pressed", grades[current.id] === "wrong");
    }
    function show() {
      current = pool[position];
      $("question").hidden = !current;
      $("empty").hidden = !!current;
      if (!current) {
        const emptyText =
          mode === "wrong" ? "本章节暂无错题。" : "本章节暂无图片。";
        $("empty-text").textContent = emptyText;
        window.LiveAnnouncer?.announce(emptyText, "polite");
        return;
      }
      const state = view();
      $("entry").value = state.answer;
      $("prompt").textContent = current.native
        ? type === "electron"
          ? "原图标记或遮挡处分别指什么？"
          : "原图中的标记分别指什么？"
        : current.m.length === 1
          ? "箭头指的是什么？"
          : "箭头 1–" + current.m.length + " 分别指什么？";
      $("progress").textContent =
        "第 " + (position + 1) + " / " + pool.length + " 题";
      $("prev").disabled = position === 0;
      $("next").disabled = position === pool.length - 1;
      draw($("photo"), current);
      updateAnswer();
    }
    function reset() {
      pool = bank.cards.filter(
        (q) =>
          (chapter === "all" || q.c === Number(chapter)) &&
          (mode !== "wrong" || grades[q.id] === "wrong"),
      );
      if (mode === "shuffle") {
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
      }
      for (const btn of $("chapters").children)
        btn.setAttribute(
          "aria-current",
          String(btn.dataset.chapter === chapter),
        );
      $("chapter").value = chapter;
      $("mode").value = mode;
      views.clear();
      position = 0;
      show();
    }
    function toggle() {
      if (current) {
        view().open = !view().open;
        updateAnswer();
        draw($("photo"), current);
        if (view().open) {
          const labels = getStructureLabels(current);
          window.LiveAnnouncer?.announce(
            labels.length ? "已显示答案：" + labels.join("、") : "已显示答案",
            "polite",
          );
        } else {
          window.LiveAnnouncer?.announce("已收起答案", "polite");
        }
      }
    }
    function move(step) {
      if (pool[position + step]) {
        position += step;
        show();
      }
    }
    $("subtitle").textContent = bank.cards.length + " 张图 · 中英对照";
    $("bank-status").hidden = true;
    $("practice").hidden = false;
    for (const [value, title] of [
      ["all", "全部章节"],
      ...bank.chapters.map((title, index) => [String(index), title]),
    ]) {
      const count = bank.cards.filter(
        (q) => value === "all" || q.c === Number(value),
      ).length;
      if (!count) continue;
      $("chapter").add(new Option(title + "（" + count + "）", value));
      const button = document.createElement("button"),
        badge = document.createElement("span");
      button.textContent = title;
      badge.textContent = count;
      button.append(badge);
      button.dataset.chapter = value;
      button.addEventListener("click", () => {
        chapter = value;
        reset();
      });
      $("chapters").append(button);
    }
    $("chapter").addEventListener("change", (e) => {
      chapter = e.target.value;
      reset();
    });
    $("mode").addEventListener("change", (e) => {
      mode = e.target.value;
      reset();
    });
    $("all").onclick = () => {
      chapter = "all";
      mode = "ordered";
      reset();
    };
    $("prev").onclick = () => move(-1);
    $("next").onclick = () => move(1);
    $("form").onsubmit = (e) => {
      e.preventDefault();
      toggle();
    };
    $("entry").oninput = (e) => {
      view().answer = e.target.value;
    };
    const backupLib = window.QuizProgressBackup || null;
    function updateBackupSummary() {
      const summaryEl = $("microscopy-backup-summary");
      if (!summaryEl) return;
      if (backupLib) {
        const all = backupLib.readMicroscopyGrades();
        summaryEl.textContent = `已记录：光镜 ${Object.keys(all.light).length} 张 · 电镜 ${Object.keys(all.electron).length} 张`;
      } else {
        summaryEl.textContent = `已记录：${Object.keys(grades).length} 张`;
      }
    }
    function setBackupStatus(msg, isError = false) {
      const statusEl = $("microscopy-backup-status");
      if (!statusEl) return;
      if (!msg) {
        statusEl.textContent = "";
        statusEl.hidden = true;
        statusEl.classList.remove("is-error");
        return;
      }
      statusEl.textContent = msg;
      statusEl.classList.toggle("is-error", Boolean(isError));
      statusEl.setAttribute("role", isError ? "alert" : "status");
      statusEl.hidden = false;
      window.LiveAnnouncer?.announce(msg, isError ? "assertive" : "polite");
    }
    for (const btn of [$("right"), $("wrong")]) {
      btn.onclick = () => {
        grades[current.id] = btn.dataset.grade;
        save();
        updateAnswer();
        updateBackupSummary();
        window.LiveAnnouncer?.announce(
          btn.dataset.grade === "right" ? "已标记为答对" : "已标记为答错或不确定",
          "polite",
        );
      };
    }
    const btnExport = $("btn-microscopy-export");
    const btnImport = $("btn-microscopy-import");
    const importInput = $("microscopy-import-input");
    if (btnExport && backupLib) {
      btnExport.onclick = () => {
        const payload = backupLib.buildMicroscopyBackup();
        const stamp = backupLib.formatDateStamp();
        backupLib.downloadJsonFile(`histology-microscopy-backup-${stamp}.json`, payload);
        updateBackupSummary();
        setBackupStatus("已导出标本识图成绩 JSON 备份。", false);
      };
    }
    if (btnImport && importInput) {
      btnImport.onclick = () => importInput.click();
    }
    if (importInput && backupLib) {
      importInput.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = backupLib.parseBackupPayload(String(reader.result));
            if (!parsed.hasMicroscopy) {
              throw new Error("该备份文件中不包含标本识图成绩记录。");
            }
            const written = backupLib.writeMicroscopyGrades(parsed.microscopy, { mode: "merge" });
            if (written[type]) {
              grades = written[type];
            }
            updateBackupSummary();
            if (mode === "wrong") {
              reset();
            } else if (current) {
              updateAnswer();
            }
            setBackupStatus(
              `合并导入成功：已合并光镜 ${parsed.summary.lightCount} 张、电镜 ${parsed.summary.electronCount} 张记录（原有记录均已保留）。`,
              false,
            );
          } catch (err) {
            setBackupStatus(
              `导入失败：${err && err.message ? err.message : "请选择有效的 JSON 备份文件。"}`,
              true,
            );
          }
        };
        reader.readAsText(file, "utf-8");
        e.target.value = "";
      });
    }
    updateBackupSummary();
    $("retry-image").onclick = () => {
      const holder = $("photo");
      const img = holder.querySelector("img");
      const url = img.src;
      img.removeAttribute("src");
      loadImage(holder, img, url, prefetchUpcoming);
    };
    function openZoom(trigger) {
      if (!current || $("stage").disabled) return;
      const zoom = $("zoom");
      const returnTarget =
        trigger && trigger !== $("photo") && !$("photo").contains(trigger)
          ? trigger
          : $("stage");
      zoom.style.setProperty("--zoom-ratio", current.w / current.h);
      draw($("zoom-photo"), current);
      if (window.FocusManager?.openModalDialog) {
        window.FocusManager.openModalDialog(zoom, returnTarget, $("close"));
      } else {
        zoom.showModal();
        $("close").focus();
      }
    }
    $("stage").onclick = () => openZoom($("stage"));
    $("photo").onclick = () => openZoom($("stage"));
    $("zoom").addEventListener("close", () =>
      $("zoom-photo").replaceChildren(),
    );
    $("close").onclick = () => {
      if (window.FocusManager?.closeModalDialog) {
        window.FocusManager.closeModalDialog($("zoom"));
      } else {
        $("zoom").close();
      }
    };
    document.addEventListener("keydown", (e) => {
      if (!current || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        $("zoom").open ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        target?.isContentEditable ||
        target?.closest(INTERACTIVE_SHORTCUT_GUARD) ||
        (e.key === " " && target?.closest("button"))
      )
        return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        if (e.key === " ") toggle();
        else move(e.key === "ArrowLeft" ? -1 : 1);
      }
    });
    reset();
  }
})();
