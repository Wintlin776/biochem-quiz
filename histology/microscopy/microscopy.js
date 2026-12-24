(() => {
  const IMAGE_ROOT =
    "https://raw.githubusercontent.com/Wintlin776/biochem-quiz/99b2d1fa9e7704e3338b58a78db89fe6c4ef704b";
  const $ = (id) => document.getElementById(id);
  const type =
    new URLSearchParams(location.search).get("type") === "electron"
      ? "electron"
      : "light";
  const title = type === "electron" ? "电镜" : "光镜";
  document.title = "标本识图 · " + title;
  $(type + "-tab").setAttribute("aria-current", "page");

  const data = document.createElement("script");
  data.src = type + ".js";
  data.onload = () => start(window.MicroscopyBank);
  data.onerror = () => {
    $("bank-status").textContent = "题库加载失败，请刷新页面重试。";
  };
  document.head.append(data);

  function loadImage(holder, img, url) {
    const inQuestion = holder === $("photo");
    holder.setAttribute("data-loading", "");
    if (inQuestion) {
      $("stage").disabled = true;
      $("image-status").textContent = "正在从 GitHub 加载图片…";
      $("retry-image").hidden = true;
    }
    img.onload = () => {
      if (!holder.contains(img)) return;
      holder.removeAttribute("data-loading");
      if (inQuestion) {
        $("stage").disabled = false;
        $("image-status").textContent = "";
      }
    };
    img.onerror = () => {
      if (!holder.contains(img) || !inQuestion) return;
      $("image-status").textContent = "无法从 GitHub 加载图片。";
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
    function draw(holder, card) {
      const imageUrl = IMAGE_ROOT + "/" + type + "/" + card.id + ".jpg";
      let img = holder.querySelector("img");
      const needsImage = !img || img.src !== imageUrl;
      if (needsImage) {
        img = document.createElement("img");
        img.alt = title + "照片，请辨认图中标记";
        img.width = card.w;
        img.height = card.h;
      }
      for (const overlay of holder.querySelectorAll(".conceal, svg"))
        overlay.remove();
      const [w, h] = [card.w, card.h];
      holder.style.setProperty("--ratio", w / h);
      if (needsImage) {
        holder.replaceChildren(img);
        loadImage(holder, img, imageUrl);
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
        $("empty-text").textContent =
          mode === "wrong" ? "本章节暂无错题。" : "本章节暂无图片。";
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
    for (const btn of [$("right"), $("wrong")]) {
      btn.onclick = () => {
        grades[current.id] = btn.dataset.grade;
        save();
        updateAnswer();
      };
    }
    $("retry-image").onclick = () => {
      const holder = $("photo");
      const img = holder.querySelector("img");
      const url = img.src;
      img.removeAttribute("src");
      loadImage(holder, img, url);
    };
    function openZoom() {
      if (!current || $("stage").disabled) return;
      $("zoom").style.setProperty("--zoom-ratio", current.w / current.h);
      draw($("zoom-photo"), current);
      $("zoom").showModal();
    }
    $("stage").onclick = openZoom;
    $("photo").onclick = openZoom;
    $("zoom").addEventListener("close", () =>
      $("zoom-photo").replaceChildren(),
    );
    $("close").onclick = () => $("zoom").close();

    // Errata reporting modal
    const CLOUD_SUPPORTED =
      location.protocol === "http:" || location.protocol === "https:";
    const SHARED_SYNC_KEY = "medical_quiz_shared_sync_key_v1";
    let errataCategory = "wrong_answer";
    let errataSubmitting = false;
    let toastTimer = null;

    function showToast(msg, isErr) {
      const el = $("microscopyToast");
      if (!el) return;
      el.textContent = msg;
      el.className = "admin-toast" + (isErr ? " is-err" : "");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
    }

    function setErrataCategory(cat) {
      errataCategory = cat || "wrong_answer";
      const group = $("errataCategoryGroup");
      if (!group) return;
      group.querySelectorAll(".errata-pill").forEach((btn) => {
        const active = btn.dataset.category === errataCategory;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-checked", active ? "true" : "false");
      });
    }

    function updateErrataCharCount() {
      const input = $("errataNoteInput");
      const counter = $("errataCharCount");
      if (input && counter) {
        counter.textContent = `${input.value.length} / 500`;
      }
    }

    function showErrataFeedback(msg, isErr) {
      const el = $("errataFeedback");
      if (!el) return;
      if (!msg) {
        el.textContent = "";
        el.className = "errata-feedback hidden";
        return;
      }
      el.textContent = msg;
      el.className = "errata-feedback" + (isErr ? " is-error" : "");
    }

    function openErrataModal(trigger) {
      const modal = $("errataModal");
      if (!modal || !current) return;
      const chapterName = bank.chapters[current.c] || "";
      const chapterText = `第 ${current.c + 1} 章${chapterName ? " " + chapterName : ""}`;
      const metaTitle = $("errataMetaTitle");
      if (metaTitle) {
        metaTitle.textContent = `标本识图（${title}） · ${chapterText} · 标本 #${current.id}`;
      }
      const metaExcerpt = $("errataMetaExcerpt");
      if (metaExcerpt) {
        const promptText = $("prompt")?.textContent || "";
        const srcText = current.src ? `（${current.src}）` : "";
        metaExcerpt.textContent = `${promptText}${srcText}`.trim();
      }
      const imgFailed = !$("retry-image").hidden;
      setErrataCategory(imgFailed ? "broken_image" : "wrong_answer");
      if ($("errataNoteInput")) $("errataNoteInput").value = "";
      updateErrataCharCount();
      showErrataFeedback("", false);
      if ($("btnSubmitErrata")) {
        $("btnSubmitErrata").disabled = false;
        $("btnSubmitErrata").textContent = "提交勘误";
      }
      const opener = trigger instanceof HTMLElement ? trigger : $("btnErrata");
      const firstActive = modal.querySelector(".errata-pill.active") || $("btnCloseErrataModal");
      if (window.FocusManager) {
        window.FocusManager.openModalDialog(modal, opener, firstActive);
      } else {
        modal.showModal();
      }
    }

    function closeErrataModal() {
      const modal = $("errataModal");
      if (!modal || !modal.open) return;
      if (window.FocusManager) {
        window.FocusManager.closeModalDialog(modal);
      } else {
        modal.close();
      }
    }

    async function submitErrata() {
      if (errataSubmitting || !current) return;
      const note = ($("errataNoteInput")?.value || "").trim();
      if (note.length > 500) {
        showErrataFeedback("补充说明不能超过 500 字，请精简后再提交。", true);
        return;
      }
      if (!CLOUD_SUPPORTED) {
        showErrataFeedback(
          "当前为离线本地模式（file://），无法连接勘误服务器。请联网访问在线版后提交勘误。",
          true,
        );
        return;
      }
      const chapterName = bank.chapters[current.c] || "";
      const chapterPayload = `${type} · 第 ${current.c + 1} 章${chapterName ? " " + chapterName : ""}`;
      const promptText = $("prompt")?.textContent || "";
      const stemExcerpt = `${promptText}${current.src ? " · " + current.src : ""}`.slice(0, 240);

      errataSubmitting = true;
      const submitBtn = $("btnSubmitErrata");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "提交中…";
      }
      showErrataFeedback("", false);

      try {
        const headers = { "Content-Type": "application/json" };
        let syncKey = "";
        try {
          syncKey = (localStorage.getItem(SHARED_SYNC_KEY) || "").trim();
        } catch {}
        if (syncKey) headers["X-Sync-Key"] = syncKey;
        const res = await fetch("/api/errata", {
          method: "POST",
          headers,
          body: JSON.stringify({
            course: "microscopy",
            chapter: chapterPayload,
            questionId: `${type}:${current.id}`,
            questionNum: String(current.id),
            category: errataCategory,
            note,
            stemExcerpt,
          }),
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showErrataFeedback(
            data.error || `提交失败（HTTP ${res.status}），请稍后重试。`,
            true,
          );
          return;
        }
        closeErrataModal();
        showToast("感谢反馈，勘误已提交");
      } catch {
        showErrataFeedback("无法连接勘误服务器，请检查网络或稍后重试。", true);
      } finally {
        errataSubmitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "提交勘误";
        }
      }
    }

    $("btnErrata")?.addEventListener("click", (e) =>
      openErrataModal(e.currentTarget),
    );
    $("btnCloseErrataModal")?.addEventListener("click", closeErrataModal);
    $("btnCancelErrata")?.addEventListener("click", closeErrataModal);
    $("errataCategoryGroup")?.addEventListener("click", (e) => {
      const pill = e.target.closest(".errata-pill[data-category]");
      if (pill) setErrataCategory(pill.dataset.category);
    });
    $("errataNoteInput")?.addEventListener("input", updateErrataCharCount);
    $("errataForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitErrata();
    });

    document.addEventListener("keydown", (e) => {
      if (!current || e.defaultPrevented) return;
      if (
        $("zoom").open ||
        $("errataModal")?.open ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.target.closest("input,select,textarea") ||
        (e.key === " " && e.target.closest("button"))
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
