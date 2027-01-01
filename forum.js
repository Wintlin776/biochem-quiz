// One discussion per reported question, shared by the portal and course views.
(function () {
  "use strict";
  function formatCommentLabel(count) {
    const n = Math.max(0, Number(count) || 0);
    return n > 0 ? `评论 (${n})` : "评论";
  }

  async function request(course, key, body, params = {}) {
    const query = new URLSearchParams({ course, ...params });
    const response = await fetch("/api/corrections?" + query, {
      method: body ? "POST" : "GET",
      headers: { ...(key ? { "X-Sync-Key": key } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(result.error || "请求失败");
      err.fromServer = true;
      throw err;
    }
    return result;
  }

  function toggleComments(article, course, question, key, loginHref, options = {}) {
    const { onLogin, onCountChange, onCountSync } = options || {};
    const trigger = article.querySelector("[data-comments]");
    const previous = article.querySelector(".forum-thread");
    if (previous) {
      previous.hidden = !previous.hidden;
      trigger?.setAttribute("aria-expanded", String(!previous.hidden));
      return;
    }
    trigger?.setAttribute("aria-expanded", "true");
    const thread = document.createElement("section");
    thread.className = "forum-thread";
    thread.innerHTML = `<form class="forum-form">
      <textarea aria-label="评论内容" rows="2" maxlength="500" required placeholder="分享你的判断依据（公开可见，限 500 字）"></textarea>
      <div class="forum-form-actions"><button type="submit">发表评论</button></div></form>
      <div class="forum-posts"></div>
      <div class="forum-thread-footer">
        <div role="status" class="forum-thread-status"></div>
        <button type="button" class="forum-older" hidden>更早的评论</button>
      </div>`;
    article.appendChild(thread);
    const form = thread.querySelector("form");
    const input = form.querySelector("textarea");
    const status = thread.querySelector('[role="status"]');
    const posts = thread.querySelector(".forum-posts");
    const older = thread.querySelector(".forum-older");
    if (!key) {
      if (typeof onLogin === "function") {
        const login = document.createElement("button");
        login.type = "button";
        login.className = "forum-login-link";
        login.textContent = "登录后评论";
        login.addEventListener("click", () => onLogin(login));
        form.replaceWith(login);
      } else {
        const login = document.createElement("a");
        login.className = "forum-login-link";
        login.href = loginHref;
        login.textContent = "登录后评论";
        form.replaceWith(login);
      }
    }
    let busy = false;
    let cursor;
    let hasMore = false;
    let retryAppend = false;

    function buildDeleteControls(post) {
      const actions = document.createElement("span");
      actions.className = "forum-post-actions";

      function showDeleteButton(restoreFocus = false) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "forum-delete-btn";
        remove.textContent = "删除";
        remove.disabled = busy;
        remove.addEventListener("click", () => showConfirmControls());
        actions.replaceChildren(remove);
        if (restoreFocus) remove.focus();
      }

      function showConfirmControls() {
        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "forum-confirm-delete";
        confirmBtn.textContent = "确认删除";
        confirmBtn.disabled = busy;
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "forum-cancel-delete";
        cancelBtn.textContent = "取消";
        cancelBtn.disabled = busy;

        confirmBtn.addEventListener("click", () => {
          load({ action: "delete_comment", id: post.id });
        });
        cancelBtn.addEventListener("click", () => showDeleteButton(true));
        actions.replaceChildren(confirmBtn, cancelBtn);
        cancelBtn.focus();
      }

      actions.addEventListener("keydown", event => {
        if (event.key === "Escape" && actions.querySelector(".forum-confirm-delete")) {
          event.preventDefault();
          event.stopPropagation();
          showDeleteButton(true);
        }
      });

      showDeleteButton(false);
      return actions;
    }

    async function load(body, append = false) {
      if (busy) return;
      busy = true;
      status.textContent = append ? "正在加载更早的评论…" : "请稍候…";
      input.readOnly = true;
      thread.querySelectorAll("button").forEach(btn => btn.disabled = true);
      let mutated = false;
      try {
        if (body) {
          await request(course, key, { ...body, question });
          mutated = true;
          if (body.action === "comment") {
            input.value = "";
            if (typeof onCountChange === "function") onCountChange(1);
          } else if (body.action === "delete_comment") {
            if (typeof onCountChange === "function") onCountChange(-1);
          }
        }
        const data = await request(course, key, null, { thread: question, ...(append ? { before: cursor } : {}) });
        if (!append) {
          posts.replaceChildren();
          cursor = undefined;
        }
        for (const post of data.comments) {
          const row = document.createElement("div");
          row.className = "forum-post";
          const head = document.createElement("div");
          head.className = "forum-post-head";
          const meta = document.createElement("small");
          meta.textContent = (post.mine ? "我" : "同学") + " · " + new Date(post.createdAt).toLocaleString("zh-CN");
          head.appendChild(meta);
          if (post.canDelete) {
            head.appendChild(buildDeleteControls(post));
          }
          const text = document.createElement("p");
          text.textContent = post.content;
          row.append(head, text);
          posts.appendChild(row);
          cursor = post.id;
        }
        hasMore = Boolean(data.more);
        retryAppend = true;
        older.hidden = !hasMore;
        older.textContent = "更早的评论";
        if (!append && !hasMore && typeof onCountSync === "function") {
          onCountSync(posts.childElementCount);
        }
        status.textContent = posts.childElementCount ? "" : "暂无评论";
      } catch (err) {
        const serverMsg = err && err.fromServer ? err.message : "";
        if (body && !mutated) {
          status.textContent = serverMsg || "操作失败，请稍后重试";
        } else if (append) {
          retryAppend = true;
          status.textContent = serverMsg || "更早的评论加载失败";
          older.hidden = false;
          older.textContent = "重试加载更早的评论";
        } else {
          retryAppend = false;
          status.textContent = serverMsg || "评论加载失败，请稍后重试";
          older.hidden = false;
          older.textContent = "重新加载";
        }
      } finally {
        busy = false;
        input.readOnly = false;
        thread.querySelectorAll("button").forEach(btn => btn.disabled = false);
      }
    }
    older.addEventListener("click", () => {
      load(null, retryAppend);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!input.value.trim()) {
        status.textContent = "请输入评论内容";
        return;
      }
      load({ action: "comment", content: input.value.trim() });
    });
    load(null, false);
  }
  window.QuizForum = { request, toggleComments, formatCommentLabel };
})();
