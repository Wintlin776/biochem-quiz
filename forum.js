// One discussion per reported question, shared by the portal and course views.
(function () {
  "use strict";
  async function request(course, key, body, params = {}) {
    const query = new URLSearchParams({ course, ...params });
    const response = await fetch("/api/corrections?" + query, {
      method: body ? "POST" : "GET",
      headers: { ...(key ? { "X-Sync-Key": key } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "请求失败");
    return result;
  }

  function toggleComments(article, course, question, key, loginHref) {
    const trigger = article.querySelector("[data-comments]");
    const previous = article.querySelector(".forum-thread");
    if (previous) {
      previous.hidden = !previous.hidden;
      trigger.setAttribute("aria-expanded", String(!previous.hidden));
      return;
    }
    trigger.setAttribute("aria-expanded", "true");
    const thread = document.createElement("section");
    thread.className = "forum-thread";
    thread.innerHTML = `<form>
      <textarea aria-label="评论内容" rows="2" maxlength="500" required placeholder="分享你的判断依据（公开可见，限 500 字）"></textarea>
      <button type="submit">发表评论</button></form>
      <div role="status"></div><div class="forum-posts"></div>
      <button type="button" class="forum-older" hidden>更早的评论</button>`;
    article.appendChild(thread);
    const form = thread.querySelector("form");
    const input = form.querySelector("textarea");
    const status = thread.querySelector('[role="status"]');
    const posts = thread.querySelector(".forum-posts");
    const older = thread.querySelector(".forum-older");
    if (!key) {
      const login = document.createElement("a");
      login.href = loginHref;
      login.textContent = "登录后评论";
      form.replaceWith(login);
    }
    let busy = false;
    let cursor;
    async function load(body, append = false) {
      if (busy) return;
      busy = true;
      status.textContent = "请稍候…";
      input.readOnly = true;
      thread.querySelectorAll("button").forEach(btn => btn.disabled = true);
      try {
        if (body) {
          await request(course, key, { ...body, question });
          if (body.action === "comment") input.value = "";
        }
        const data = await request(course, key, null, { thread: question, ...(append ? { before: cursor } : {}) });
        if (!append) posts.replaceChildren();
        for (const post of data.comments) {
          const row = document.createElement("div");
          const meta = document.createElement("small");
          meta.textContent = (post.mine ? "我" : "同学") + " · " + new Date(post.createdAt).toLocaleString("zh-CN");
          const text = document.createElement("p");
          text.textContent = post.content;
          row.append(meta);
          if (post.canDelete) {
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "删除";
            remove.addEventListener("click", () => {
              if (confirm("删除这条评论？")) load({ action: "delete_comment", id: post.id });
            });
            row.appendChild(remove);
          }
          row.appendChild(text);
          posts.appendChild(row);
          cursor = post.id;
        }
        older.hidden = !data.more;
        status.textContent = posts.childElementCount ? "" : "暂无评论";
      } catch (err) {
        status.textContent = err.message || "评论加载失败，请稍后重试";
        older.hidden = false;
        older.textContent = "重新加载";
      } finally {
        busy = false;
        input.readOnly = false;
        thread.querySelectorAll("button").forEach(btn => btn.disabled = false);
      }
    }
    older.addEventListener("click", () => {
      const append = older.textContent === "更早的评论";
      older.textContent = "更早的评论";
      load(null, append);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!input.value.trim()) {
        status.textContent = "请输入评论内容";
        return;
      }
      load({ action: "comment", content: input.value.trim() });
    });
    load();
  }
  window.QuizForum = { request, toggleComments };
})();
